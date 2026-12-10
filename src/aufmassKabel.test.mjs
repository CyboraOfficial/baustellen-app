import { strict as assert } from "node:assert";
import { test } from "node:test";
import { calculateKabelSummen, addKabelverlegenGrabenPosition, getKabelverlegenMastSuggestion, calculateMuffenMontierenErw } from "./aufmassKabel.mjs";
import { LK_SIKA_TAUSCH_ACTION } from "./projectTemplate.mjs";

test("Kabelmengen werden aus dem Kabel-Feld nach Mastaktion summiert", () => {
  const summen = calculateKabelSummen([
    { aktion: "Montage", aufmassKabel: "10,5", aufmassKabelErw: "3,25", grabenKabelverlegen: "100", grabenKabelverlegenErw: "150" },
    { aktion: "Montage", aufmassKabel: "1" },
    { aktion: "Tausch", aufmassKabel: "4,5", aufmassKabelErw: "99", grabenKabelverlegenTausch: "200" },
    { aktion: LK_SIKA_TAUSCH_ACTION, aufmassKabel: "2" },
    { aktion: "Demontage", aufmassKabel: "3", grabenKabelverlegenDemo: "300" }
  ]);

  assert.deepEqual(summen, { ans: 11.5, aend: 6.5, abr: 3, erw: 3.25, nichtZugeordnet: 0, gesamt: 24.25 });
});

test("Leere und alte Einträge sowie unbekannte Aktionen bleiben nachvollziehbar", () => {
  assert.deepEqual(calculateKabelSummen(undefined), { ans: 0, aend: 0, abr: 0, erw: 0, nichtZugeordnet: 0, gesamt: 0 });
  assert.deepEqual(calculateKabelSummen([
    { aufmassKabel: "2" },
    { aktion: "Sonstige", aufmassKabel: "5" },
    { aktion: "Tausch", aufmassKabel: "" }
  ]), { ans: 2, aend: 0, abr: 0, erw: 0, nichtZugeordnet: 5, gesamt: 7 });
});

test("Kabel verlegen Mast schlägt 1,5 m je Netzanschluss nur für leere Felder vor", () => {
  assert.equal(getKabelverlegenMastSuggestion("", "2", "10"), "3");
  assert.equal(getKabelverlegenMastSuggestion("", "1", "5,5"), "1,5");
  assert.equal(getKabelverlegenMastSuggestion("4", "2", "10"), null);
  assert.equal(getKabelverlegenMastSuggestion("", "0", "10"), null);
});

test("Kabel verlegen Mast wird ohne Kabel im Graben nicht vorbelegt", () => {
  assert.equal(getKabelverlegenMastSuggestion("", "2", ""), null);
  assert.equal(getKabelverlegenMastSuggestion("", "2", "0"), null);
  assert.equal(getKabelverlegenMastSuggestion("", "2"), null);
});

test("Kabel verlegen Graben folgt je Mast der ANS/ERW-Grenze des Grabens", () => {
  const ans = { total: 0, items: [] };
  const erw = { total: 0, items: [] };

  addKabelverlegenGrabenPosition(
    { aktion: "Montage", grabenTiefeBreite: "25", grabenKabelverlegenErw: "2,5" },
    "Mast 1", ans, erw
  );
  addKabelverlegenGrabenPosition(
    { aktion: "Montage", grabenTiefeBreite: "25,01", grabenKabelverlegenErw: "3" },
    "Mast 2", ans, erw
  );
  addKabelverlegenGrabenPosition(
    { aktion: "Montage", grabenTiefeBreite: "10", grabenKabelverlegenErw: "40" },
    "Mast 3", ans, erw
  );
  addKabelverlegenGrabenPosition(
    { aktion: "Montage", grabenTiefeBreite: "", grabenKabelverlegenErw: "1,5" },
    "Mast 4", ans, erw
  );
  addKabelverlegenGrabenPosition(
    { aktion: "Tausch", grabenTiefeBreite: "30", grabenKabelverlegenErw: "99" },
    "Mast 5", ans, erw
  );

  assert.deepEqual(ans, {
    total: 44,
    items: [{ label: "Mast 1", val: 2.5 }, { label: "Mast 3", val: 40 }, { label: "Mast 4", val: 1.5 }]
  });
  assert.deepEqual(erw, {
    total: 3,
    items: [{ label: "Mast 2", val: 3 }]
  });
});

test("ERW-Muffen werden getrennt von ANS und nur für Montage summiert", () => {
  assert.deepEqual(calculateMuffenMontierenErw([
    { mastLabel: "Mast 1", aktion: "Montage", muffenMontierenUeber1m: "8", muffenMontierenErw: "2" },
    { mastLabel: "Mast 2", aktion: "Montage", muffenMontierenErw: "3" },
    { mastLabel: "Mast 3", aktion: "Demontage", muffenMontierenErw: "9" }
  ]), {
    title: "Muffen montieren ERW (Stk)",
    total: 5,
    items: [{ label: "Mast 1", val: 2 }, { label: "Mast 2", val: 3 }]
  });
});
