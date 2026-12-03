import { strict as assert } from "node:assert";
import { test } from "node:test";
import { HSW_UNASSIGNED_POSITIONS, orderHswBillingCategories } from "./abrechnungHsw.mjs";

test("HSW-Positionen werden umbenannt und in der LV-Bildreihenfolge sortiert", () => {
  const result = orderHswBillingCategories([
    { title: "LK demontieren (Stk)", total: 1, items: [] },
    { title: "Transport (Std)", total: 2, items: [] },
    { title: "LV-2.1.10 Lichtmast bis 5,00 m Lichtpunkthöhe errichten (Stk)", total: 3, items: [] },
    { title: "LV-2.1.20 Lichtmast bis 5,00 m Lichtpunkthöhe demontieren (Stk)", total: 1, items: [] },
    { title: "LV-2.1.30 Lichtmast errichten 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)", total: 1, items: [] },
    { title: "Störungseinsatz Gefahr im Verzug", total: 1, items: [] },
    { title: "Steckdosenanschluss montieren (Stk)", total: 1, items: [] }
  ]);

  assert.deepEqual(result.mapped.map(({ title }) => title), [
    "LV-1.2.20 Störungseinsatz Gefahr im Verzug (Stk)",
    "LV-2.1.10 Lichtmast bis 5,00 m Lichtpunkthöhe errichten (Stk)",
    "LV-2.1.30 Lichtmast errichten 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)",
    "LV-2.1.20 Lichtmast bis 5,00 m Lichtpunkthöhe demontieren (Stk)",
    "LV-2.2.20 Steckdosenanschluss Montage an neu errichtetem Mast (Stk)",
    "LV-2.2.40 Mastleuchte demontieren (Stk)",
    "LV-2.5.40 Masttransport bis 8,00 m Lichtpunkthöhe (Std)"
  ]);
  assert.equal(result.mapped.at(-1).unit, "Std");
});

test("Oberflächen werden mit derselben Menge in alle zugeordneten LV-Positionen übernommen", () => {
  const result = orderHswBillingCategories([
    { title: "Asphalt / Bitum (m²)", total: 4.5, items: [{ label: "Mast 1", val: 4.5 }] },
    { title: "Platten / Pflaster (m²)", total: 2, items: [{ label: "Mast 2", val: 2 }] }
  ]);

  assert.deepEqual(result.mapped.map(({ title }) => title), [
    "LV-2.3.10 Gehwegplatten und Verbundpflaster aufnehmen (m²)",
    "LV-2.3.20 Gebundene Oberflächen aufbrechen (m²)",
    "LV-2.3.30 Asphalttragschicht herstellen (m²)",
    "LV-2.3.40 Asphaltdeckschicht herstellen (m²)",
    "LV-2.3.50 Wiederverlegung von Gehwegplatten und Verbundpflaster (m²)"
  ]);
  assert.deepEqual(result.mapped.map(({ total }) => total), [2, 4.5, 4.5, 4.5, 2]);
});

test("LK-, SiKa-, Ausleger- und sonstige bestätigte Zuordnungen erhalten die LV-Titel", () => {
  const result = orderHswBillingCategories([
    { title: "SiKa tauschen (Stk)", total: 1, items: [] },
    { title: "Ausleger demontieren (Stk)", total: 2, items: [] },
    { title: "Handarbeit (Std)", total: 3, items: [] },
    { title: "Rasenkantenstein (Stk)", total: 4, items: [] },
    { title: "Bordstein (Stk)", total: 5, items: [] },
    { title: "Kfz-, Geräte- und Mitarbeitereinsatz", total: 1, items: [] }
  ]);

  assert.deepEqual(result.mapped.map(({ title }) => title), [
    "LV-1.2.30 Kfz-, Geräte- und Mitarbeitereinsatz (Stk)",
    "LV-2.2.80 Sicherungskasten auswechseln (Stk)",
    "LV-2.3.70 Bordstein in Beton aufnehmen (Stk)",
    "LV-2.3.90 Rasenkantensteine in Sand betten aufnehmen und wieder setzen (Stk)",
    "LV-2.5.70 Ausleger demontieren (Stk)",
    "LV-3.1.10 Zum Nachweis für eine Arbeitskraft (Std)"
  ]);
});

test("Rinnenflussbahn wird als LV-2.3.80 einsortiert und übrige HSW-Kategorien bleiben erhalten", () => {
  const leftover = { title: "Rinnenflussbahn (m²)", total: 3, unit: "m²", items: [] };
  const bordstein = { title: "Bordstein (Stk)", total: 1, items: [] };
  const rasenkante = { title: "Rasenkantenstein (Stk)", total: 2, items: [] };
  const unassigned = { title: "Andere HSW-Position (Stk)", total: 1, items: [] };
  const result = orderHswBillingCategories([
    rasenkante,
    leftover,
    bordstein,
    unassigned
  ]);

  assert.deepEqual(result.mapped.map(({ title }) => title), [
    "LV-2.3.70 Bordstein in Beton aufnehmen (Stk)",
    "LV-2.3.80 Rinnenflussbahn/-platten in Beton aufnehmen und wieder setzen (m²)",
    "LV-2.3.90 Rasenkantensteine in Sand betten aufnehmen und wieder setzen (Stk)"
  ]);
  assert.equal(result.mapped[1].total, 3);
  assert.equal(result.mapped[1].unit, "m²");
  assert.deepEqual(result.remaining, [unassigned]);
  assert.deepEqual(HSW_UNASSIGNED_POSITIONS, []);
});
