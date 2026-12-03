import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clearAufmassFields, getAufmassClearedFields, hasAufmassValues } from "./aufmassAbhaengigkeiten.mjs";

test("Montage-Aktionswechsel entfernt nur abhängige Werte einschließlich verschachtelter Flächen", () => {
  const mast = {
    aktion: "Montage", netzanschlussUeber1m: "1", grabenKabelverlegen: "3",
    grabenKabelverlegenErw: "4", aufmassKabel: "5", aufmassKabelErw: "6",
    montagegrube: "1", montagegrubeOberflaechenAns: [{ x: "2", y: "3" }],
    lkMontieren: "2", aufmassNotiz: "erhalten"
  };
  const fields = getAufmassClearedFields(mast, "aktion", "Tausch");
  assert.equal(hasAufmassValues(mast, fields), true);
  const result = clearAufmassFields(mast, fields);
  assert.equal(result.netzanschlussUeber1m, "");
  assert.equal(result.grabenKabelverlegen, "");
  assert.equal(result.grabenKabelverlegenErw, "");
  assert.equal(result.aufmassKabelErw, "");
  assert.deepEqual(result.montagegrubeOberflaechenAns, []);
  assert.equal(result.aufmassKabel, "5");
  assert.equal(result.lkMontieren, "2");
  assert.equal(result.aufmassNotiz, "erhalten");
  assert.equal(mast.aufmassKabelErw, "6");
});

test("Ein Montageanschluss oder eine Montagegrube löscht nur ihre eigenen Unterfelder", () => {
  const mast = {
    aktion: "Montage", netzanschlussBis1m: "1", muffenMontierenBis1m: "2",
    netzanschlussUeber1m: "1", grabenKabelverlegenErw: "3", aufmassKabelErw: "4", muffenMontierenErw: "2",
    montagegrube: "1", montagegrubeOberflaechenAns: [{ x: "1" }]
  };
  const grube = clearAufmassFields(mast, getAufmassClearedFields(mast, "montagegrube", "0"));
  assert.deepEqual(grube.montagegrubeOberflaechenAns, []);
  assert.equal(grube.grabenKabelverlegenErw, "3");
  const anschluss = clearAufmassFields(mast, getAufmassClearedFields(mast, "netzanschlussUeber1m", ""));
  assert.equal(anschluss.grabenKabelverlegenErw, "");
  assert.equal(anschluss.muffenMontierenErw, "");
  assert.deepEqual(anschluss.montagegrubeOberflaechenAns, []);
  assert.equal(anschluss.aufmassKabelErw, "4");
  assert.equal(anschluss.muffenMontierenBis1m, "2");
  assert.deepEqual(getAufmassClearedFields(mast, "netzanschlussUeber1m", "2"), []);
});

test("Gemeinsam gesteuerte Bereiche bleiben offen, bis beide Eingaben leer sind", () => {
  for (const [aktion, first, second, child, list] of [
    ["Demontage", "netzanschlussDemoAnzahl", "kabelanschlussAbr", "grabenKabelverlegenDemo", "montagegrubeOberflaechenAbr"],
    ["Tausch", "kabelAnAbklemmenAnzahl", "kabelanschlussAend", "grabenKabelverlegenTausch", "montagegrubeOberflaechenAend"]
  ]) {
    const mast = { aktion, [first]: "1", [second]: "1", [child]: "4", [list]: [{ x: "1" }] };
    assert.deepEqual(getAufmassClearedFields(mast, first, ""), []);
    const last = { ...mast, [first]: "" };
    const fields = getAufmassClearedFields(last, second, "0");
    assert.equal(hasAufmassValues(last, fields), true);
    assert.equal(clearAufmassFields(last, fields)[child], "");
  }
});

test("Leere abhängige Werte benötigen keine Bestätigung und alte unsichtbare Werte bleiben unberührt", () => {
  const mast = { aktion: "Montage", netzanschlussBis1m: "1", muffenMontierenBis1m: "", grabenKabelverlegenDemo: "7" };
  const fields = getAufmassClearedFields(mast, "netzanschlussBis1m", "");
  assert.equal(hasAufmassValues(mast, fields), false);
  assert.equal(clearAufmassFields(mast, fields).grabenKabelverlegenDemo, "7");
});
