import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  addAufmassMasten, matchAufmassMasten, nextMastNumber, normalizeMastLabels,
  parseMastNumbers, syncSharedMast, updateSharedMast
} from "./mastSync.mjs";

test("Nummernvorschlag berücksichtigt beide Listen und editierbare Bereiche", () => {
  assert.equal(nextMastNumber([], []), 1);
  assert.equal(nextMastNumber([{ mastLabel: "Mast 7a" }], [{ mastLabel: "Mast 12b" }]), 13);
  assert.deepEqual(parseMastNumbers("2, 5-7, 9"), [2, 5, 6, 7, 9]);
  for (const invalid of ["", "0", "7-2", "1,x", "1-10002", "1,,2"]) {
    assert.throws(() => parseMastNumbers(invalid));
  }
});

test("Zuordnung verwendet eindeutige IDs oder eindeutige Alt-Bezeichnungen", () => {
  const masten = [
    { id: "a", mastLabel: "Mast 1" },
    { mastLabel: "Mast 2" },
    { id: "c", mastLabel: "Mast 3a" },
    { id: "d", mastLabel: "Mast 3b" }
  ];
  assert.deepEqual(matchAufmassMasten([
    { id: "a", mastLabel: "Mast 99" },
    { id: "old", mastLabel: "Mast 2" },
    { mastLabel: "Mast 3a" },
    { id: "other", mastLabel: "Mast 3b" }
  ], masten), [0, 1, 2, -1]);
  assert.deepEqual(matchAufmassMasten([{ mastLabel: "1" }, { id: "a", mastLabel: "1" }], masten), [-1, -1]);
  assert.deepEqual(matchAufmassMasten([{ id: "a", mastLabel: "1" }], [masten[0], masten[0]]), [-1]);
  assert.deepEqual(matchAufmassMasten([{ id: "old", mastLabel: "2" }], [masten[1], { id: "other", mastLabel: "2" }]), [-1]);
});

test("Neue Masten und Dubletten erhalten auf beiden Seiten stabile Zuordnung ohne Datenverlust", () => {
  const masten = [{ id: "a", mastLabel: "Mast 1", aktion: "Montage" }];
  const aufmass = [{ id: "a", mastLabel: "Mast 1", aufmassNotiz: "erhalten", aktion: "Tausch" }];
  const added = [{ id: "b", mastLabel: "Mast 1" }, { id: "c", mastLabel: "Mast 1" }];
  const result = addAufmassMasten(masten, aufmass, added, (entries) => entries.map((mast) => ({ ...mast, aufmassKabel: "" })));
  assert.deepEqual(result.masten.map((mast) => mast.mastLabel), ["Mast 1", "Mast 1a", "Mast 1b"]);
  assert.deepEqual(result.aufmassMasten.map((mast) => mast.mastLabel), ["Mast 1", "Mast 1a", "Mast 1b"]);
  assert.equal(result.aufmassMasten[0].aufmassNotiz, "erhalten");
  assert.equal(result.aufmassMasten[0].aktion, "Tausch");
  assert.equal(masten[0].mastLabel, "Mast 1");
  assert.deepEqual(matchAufmassMasten(result.aufmassMasten, result.masten), [0, 1, 2]);
});

test("Abweichende und nur im Aufmaß vorhandene Nummern bleiben nach erneutem Laden eindeutig", () => {
  const masten = [{ id: "a", mastLabel: "Mast 1" }];
  const aufmass = [{ id: "a", mastLabel: "Mast 2", aufmassNotiz: "Notiz" }, { mastLabel: "Mast 2a" }];
  const result = addAufmassMasten(masten, aufmass, [{ id: "b", mastLabel: "Mast 2" }], (entries) => normalizeMastLabels(entries));
  assert.deepEqual(result.masten.map((mast) => mast.mastLabel), ["Mast 1", "Mast 2b"]);
  assert.deepEqual(result.aufmassMasten.map((mast) => mast.mastLabel), ["Mast 2", "Mast 2a", "Mast 2b"]);
  assert.equal(result.aufmassMasten[0].aufmassNotiz, "Notiz");
  assert.deepEqual(normalizeMastLabels(result.masten).map((mast) => mast.mastLabel), ["Mast 1", "Mast 2b"]);
  assert.deepEqual(normalizeMastLabels(result.aufmassMasten).map((mast) => mast.mastLabel), ["Mast 2", "Mast 2a", "Mast 2b"]);
});

test("Nur gemeinsame Änderungen gehen vom Aufmaß an eindeutig zugeordnete Masten", () => {
  const masten = [{ id: "a", mastLabel: "Mast 1", lphNeu: "6", aktion: "Montage" }];
  const aufmass = [{ id: "a", mastLabel: "Mast 1", aktion: "Montage", aufmassNotiz: "Alt" }];
  assert.deepEqual(updateSharedMast(aufmass[0], "lichtpunkthoehe", "7"), { lphNeu: "7" });
  assert.deepEqual(updateSharedMast({ aktion: "Demontage" }, "lichtpunkthoehe", "4"), { lphAlt: "4" });
  assert.deepEqual(syncSharedMast(aufmass[0], "lichtpunkthoehe", "7", aufmass, masten, 0), [{ ...masten[0], lphNeu: "7" }]);
  assert.deepEqual(syncSharedMast(aufmass[0], "mastTypAlt", "Gebogen", aufmass, masten, 0), [{ ...masten[0], mastTypAlt: "Gebogen" }]);
  assert.strictEqual(syncSharedMast(aufmass[0], "aufmassNotiz", "Neu", aufmass, masten, 0), masten);
  assert.strictEqual(syncSharedMast({ id: "other", mastLabel: "Mast 1" }, "aktion", "Tausch", [{ id: "other", mastLabel: "Mast 1" }], masten, 0), masten);
  assert.equal(aufmass[0].aktion, "Montage");
});
