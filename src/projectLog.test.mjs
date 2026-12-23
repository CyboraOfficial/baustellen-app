import test from "node:test";
import assert from "node:assert/strict";
import {
  appendLogEntry,
  compactLog,
  createLogEntry,
  diffAufmass,
  diffMasten,
  diffProjectFields,
  formatLogChange,
  formatLogMore,
  formatLogTime,
  parseGermanLogDate,
  summarizeLogEntry
} from "./projectLog.mjs";

const at = (iso) => new Date(iso);

test("Projektfelder: nur geänderte Felder mit alt und neu", () => {
  assert.deepEqual(
    diffProjectFields({ name: "A", notes: "x", pgk: "1" }, { name: "A", notes: "y", pgk: "1" }),
    [["Notizen", "x", "y"]]
  );
});

test("Masten: hinzugefügt, entfernt und Feldänderungen werden benannt", () => {
  const before = [
    { mastLabel: "Mast 1", aktion: "Montage", lphNeu: "6", leuchten: [{ typ: "LED", anzahl: 1 }] },
    { mastLabel: "Mast 2", aktion: "Demontage" }
  ];
  const after = [
    { mastLabel: "Mast 1", aktion: "Tausch", lphNeu: "6", leuchten: [{ typ: "LED", anzahl: 2 }] },
    { mastLabel: "Mast 3", aktion: "Montage" }
  ];
  assert.deepEqual(diffMasten(before, after), [
    ["Mast 3 hinzugefügt"],
    ["Mast 2 entfernt"],
    ["Mast 1 · Aktion", "Montage", "Tausch"],
    ["Mast 1 · Leuchten", "LED", "2× LED"]
  ]);
});

test("Masten: leere Werte gelten als gleich, viele neue Masten in einer Zeile", () => {
  assert.deepEqual(diffMasten([{ mastLabel: "1", lphAlt: "" }], [{ mastLabel: "1" }]), []);
  const many = Array.from({ length: 6 }, (_, i) => ({ mastLabel: `Mast ${i + 1}` }));
  assert.deepEqual(diffMasten([], many), [["6 Masten hinzugefügt: Mast 1, Mast 2, Mast 3, Mast 4, Mast 5, Mast 6"]]);
});

test("Aufmaß: Allgemein, Nachkalkulation und Mastfelder", () => {
  const before = { allgemein: { transport: "1", nachkalkulation: { stunden: "10" } }, masten: [{ mastLabel: "Mast 1", aufmassKabel: "" }] };
  const after = { allgemein: { transport: "2", nachkalkulation: { stunden: "12" } }, masten: [{ mastLabel: "Mast 1", aufmassKabel: "15" }] };
  assert.deepEqual(diffAufmass(before, after), [
    ["Aufmaß · Transport", "1", "2"],
    ["Nachkalkulation · Stunden", "10", "12"],
    ["Mast 1 · Kabel", "", "15"]
  ]);
  assert.deepEqual(
    diffAufmass({ masten: [] }, { masten: [{ mastLabel: "Mast 1" }, { mastLabel: "Mast 2" }] }),
    [["Aufmaß für 2 Masten angelegt: Mast 1, Mast 2"]]
  );
});

test("Zeitnahe Änderungen desselben Nutzers werden zu einem Eintrag", () => {
  let log = [];
  log = appendLogEntry(log, createLogEntry({ user: "a", time: at("2026-12-10T09:00:00"), changes: [["Notizen", "", "a"]] }));
  log = appendLogEntry(log, createLogEntry({ user: "a", time: at("2026-12-10T09:05:00"), changes: [["Notizen", "a", "ab"], ["Mast 1 · Aktion", "Montage", "Tausch"]] }));
  log = appendLogEntry(log, createLogEntry({ user: "a", time: at("2026-12-10T09:10:00"), changes: [["Mast 1 · Aktion", "Tausch", "Montage"]] }));
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].c, [["Notizen", "", "ab"]], "Zurückgesetzte Änderung entfällt");
  assert.equal(formatLogTime(log[0]), "10.12.2026 09:00–09:10");

  log = appendLogEntry(log, createLogEntry({ user: "b", time: at("2026-12-10T09:11:00"), changes: [["PGK", "", "1"]] }));
  log = appendLogEntry(log, createLogEntry({ user: "b", time: at("2026-12-10T09:40:00"), changes: [["PGK", "1", "2"]] }));
  assert.equal(log.length, 3, "anderer Nutzer bzw. > 15 min Pause → neuer Eintrag");
});

test("Ein Eintrag umfasst höchstens eine Stunde", () => {
  let log = [];
  for (let m = 0; m <= 90; m += 10) {
    log = appendLogEntry(log, createLogEntry({ user: "a", time: new Date(2026, 11, 10, 8, m), changes: [[`Feld ${m}`, "", "x"]] }));
  }
  assert.equal(log.length, 2);
});

test("Alte Einträge werden zusammengefasst, ohne Vorgänge zu verlieren", () => {
  const legacy = [
    { date: "10.12.2026, 08:00:00", user: "a", action: "Masten aktualisiert" },
    { date: "10.12.2026, 08:00:05", user: "a", action: "Masten aktualisiert" },
    { date: "10.12.2026, 08:01:00", user: "a", action: "Status geändert", changes: [{ field: "Status", old: "Offen", new: "In Arbeit" }] },
    { date: "11.12.2026, 08:00:00", user: "a", action: "Aufmaß aktualisiert" }
  ];
  const log = compactLog(legacy);
  assert.equal(log.length, 2);
  assert.deepEqual(log[0].c, [["Masten aktualisiert"], ["Status", "Offen", "In Arbeit"]]);
  assert.equal(summarizeLogEntry(log[0]), "Status · Masten");
  assert.deepEqual(compactLog(log), log, "erneutes Komprimieren ändert nichts");
  assert.ok(JSON.stringify(log).length < JSON.stringify(legacy).length);
});

test("Alles wird vollständig gespeichert: keine Kürzung, keine Zeilengrenze", () => {
  const changes = Array.from({ length: 40 }, (_, i) => [`Mast ${i + 1} · Kabel`, "", "1"]);
  const longNote = "Zeile 1\n" + "x".repeat(5000);
  changes.unshift(["Notizen", "", longNote]);
  const entry = createLogEntry({ user: "a", time: at("2026-12-10T09:00:00"), changes });
  assert.equal(entry.c.length, 41);
  assert.equal(entry.c[0][2], longNote);
  assert.equal(entry.m, undefined);
  assert.equal(formatLogMore(entry), "");
});

test("Ältere, bereits gekürzte Einträge behalten ihren Hinweis auf weitere Änderungen", () => {
  const [entry] = compactLog([{ t: 100, u: "a", c: [["PGK", "", "1"]], m: 4, mf: ["Mast 15"] }]);
  assert.equal(formatLogMore(entry), "+ 4 weitere Änderungen (Mast 15)");
});

test("Hilfsfunktionen", () => {
  assert.equal(parseGermanLogDate("1.2.2026, 9:05:00"), Date.UTC(2026, 1, 1, 8, 5) / 1000, "Winterzeit");
  assert.equal(parseGermanLogDate("10.07.2026, 14:00:00"), Date.UTC(2026, 6, 10, 12, 0) / 1000, "Sommerzeit");
  assert.equal(parseGermanLogDate("29.03.2026, 03:30"), Date.UTC(2026, 2, 29, 1, 30) / 1000, "Tag der Umstellung");
  assert.equal(parseGermanLogDate("kaputt"), 0);
  assert.equal(formatLogChange(["Kabel", "", "15"]), "Kabel: – → 15");
  assert.equal(formatLogChange(["Mast 3 hinzugefügt"]), "Mast 3 hinzugefügt");
  assert.equal(createLogEntry({ user: "a", changes: [["X", "1", "1"]] }), null);
  assert.equal(
    summarizeLogEntry({ c: [["Status", "a", "b"], ["Mast 3 · Aktion", "a", "b"], ["Aufmaß: Mast 4 hinzugefügt"], ["Nachkalkulation · Stunden", "1", "2"]] }),
    "Status · Masten: Mast 3 · Aufmaß: Mast 4 · Nachkalkulation"
  );
});

test("Ungültige Werte im gespeicherten Protokoll werden ignoriert", () => {
  const log = compactLog([
    { t: 100, u: { x: 1 }, c: [[{ a: 1 }], ["[object Object]"], ["PGK", "", "1"], "kaputt"] },
    { date: "10.12.2026, 08:00", user: "a", action: { text: "x" } }
  ]);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0], { t: 100, u: "Unbekannt", c: [["PGK", "", "1"]] });
});
