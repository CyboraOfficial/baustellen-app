import { strict as assert } from "node:assert";
import { test } from "node:test";
import { MUELLER_UNASSIGNED_POSITIONS, orderMuellerBillingCategories } from "./abrechnungMueller.mjs";

test("Müller-Positionen werden je Auftrag in Bildreihenfolge sortiert", () => {
  const result = orderMuellerBillingCategories([
    { title: "Netzanschluss demontieren (Stk)", total: 2, items: [{ label: "Mast 3", val: 2 }] },
    { title: "Graben Platten / Pflaster (ANS) (m²)", total: 4, items: [{ label: "Mast 1", val: 4 }] },
    { title: "Boden-rakete für Schutzrohr bis d90 ABR (m)", total: 7, items: [{ label: "Mast 2", val: 7 }] },
    { title: "Kabel An-/Abklemmen (Stk)", total: 1, items: [{ label: "Mast 4", val: 1 }] }
  ]);

  assert.deepEqual(result.mapped.map(({ title }) => title), [
    "LV-3047443 Aufn. u. wiederherst. Platten/Pflaster",
    "LV-3053666 1 kV Kabel ab- und wieder anklemmen",
    "LV-3053274 Boden-rakete für Schutzrohr bis d90",
    "LV-3054170 Netzanschluss demontieren"
  ]);
  assert.equal(result.mapped[2].total, 7);
  assert.equal(result.mapped[2].unit, "m");
  assert.equal(result.mapped[2].items[0].label, "Mast 2");
  assert.equal(result.remaining.length, 0);
});

test("nicht zugeordnete Abrechnungskategorien behalten Namen und Werte", () => {
  const leftover = { title: "Rasenkantenstein (Stk)", total: 3, items: [{ label: "Mast 5", val: 3 }] };
  const result = orderMuellerBillingCategories([
    leftover,
    { title: "Netzanschluss montieren ANS", total: 1, items: [{ label: "Mast 2", val: 1 }] }
  ]);

  assert.deepEqual(result.remaining, [leftover]);
  assert.equal(result.ordered.at(-1), leftover);
  assert.equal(result.mapped[0].title, "LV-3039826 Netzanschluss herstellen elektr. SB");
});

test("mehrere Oberflächenarten werden passend benannt und nach der Vorlage sortiert", () => {
  const result = orderMuellerBillingCategories([
    { title: "Graben Platten / Pflaster (ANS) (m²)", total: 3, items: [] },
    { title: "Graben Asphalt Gehweg (ÄND) (m²)", total: 5, items: [] },
    { title: "Graben Asphalt Fahrbahn (ABR) (m²)", total: 7, items: [] }
  ]);

  assert.deepEqual(result.mapped.map(({ title }) => title), [
    "LV-3047443 Aufn. u. wiederherst. Platten/Pflaster",
    "LV-3047579 Aufn./wiederherst Asphalt in Geh-/Radw.",
    "LV-3047459 Aufn./wiederherst Asphalt in Fahrbahnen"
  ]);
  assert.deepEqual(result.mapped.map(({ total, unit }) => [total, unit]), [
    [3, "m²"],
    [5, "m²"],
    [7, "m²"]
  ]);
});

test("ANS, ÄND, ABR und ERW eines Feldtyps bleiben getrennte Zeilen unter demselben LV-Namen", () => {
  const result = orderMuellerBillingCategories([
    { title: "Kabel verlegen ERW (m)", total: 4, items: [] },
    { title: "Kabelverlegen ABR (m)", total: 3, items: [] },
    { title: "Kabelverlegen ÄND (m)", total: 2, items: [] },
    { title: "Kabelverlegen ANS (m)", total: 1, items: [] }
  ]);

  assert.deepEqual(result.mapped.map(({ title, total, actionIndex }) => [title, total, actionIndex]), [
    ["LV-3053327 Kabel bis 1,5 kg/m legen/ziehen", 1, 0],
    ["LV-3053327 Kabel bis 1,5 kg/m legen/ziehen", 2, 1],
    ["LV-3053327 Kabel bis 1,5 kg/m legen/ziehen", 3, 2],
    ["LV-3053327 Kabel bis 1,5 kg/m legen/ziehen", 4, 3]
  ]);
});

test("Bodenraketen aus verschiedenen Vorgängen bleiben getrennte Zeilen", () => {
  const result = orderMuellerBillingCategories([
    { title: "Boden-rakete für Schutzrohr bis d90 ANS (m)", total: 2, items: [{ label: "Mast 1", val: 2 }] },
    { title: "Boden-rakete für Schutzrohr bis d90 ÄND (m)", total: 3, items: [{ label: "Mast 2", val: 3 }] }
  ]);

  assert.equal(result.mapped.length, 2);
  assert.deepEqual(result.mapped.map(({ title, total, actionIndex }) => [title, total, actionIndex]), [
    ["LV-3053274 Boden-rakete für Schutzrohr bis d90", 2, 0],
    ["LV-3053274 Boden-rakete für Schutzrohr bis d90", 3, 1]
  ]);
});

test("Graben und normale Montagegrube erhalten je Auftrag die passende Zul.-Einsand-Zeile", () => {
  const result = orderMuellerBillingCategories([
    { title: "Graben ERW (m)", total: 31, items: [{ label: "Mast 1", val: 31 }] },
    { title: "Montagegrube ÄND (Stk)", total: 2, items: [{ label: "Mast 2", val: 2 }] }
  ]);

  assert.deepEqual(result.mapped.map(({ title, total, unit }) => [title, total, unit]), [
    ["LV-3047424 Montagegrube Nsp OF0", 2, "Stück"],
    ["LV-3047431 Zul. Einsand. Montagegrube", 2, "Stück"],
    ["LV-3047404 Graben 30/60 OF0", 31, "m"],
    ["LV-3047427 Zul. Einsand. F-Grab bis 40cm Grabenbreite", 31, "m"]
  ]);
});

test("Vorlagenpositionen ohne eindeutiges Aufmaßfeld werden ausdrücklich ausgewiesen", () => {
  assert.deepEqual(MUELLER_UNASSIGNED_POSITIONS, []);
});

test("Bordsteine und Rinnenflussbahn erhalten die bestätigten LV-Zuordnungen und Einheiten", () => {
  const result = orderMuellerBillingCategories([
    { title: "Rinnenflussbahn (m²)", total: 3.5, items: [{ label: "Mast 2", val: 3.5 }] },
    { title: "Bordstein (m)", total: 4, items: [{ label: "Mast 1", val: 4 }] }
  ]);

  assert.deepEqual(result.mapped.map(({ title, total, unit }) => [title, total, unit]), [
    ["LV-3053265 Bordsteine in Beton aufnehmen/setzen", 4, "m"],
    ["LV-3053266 Rinnenpfl./-platten in Beton aufnehmen/setzen", 3.5, "m²"]
  ]);
});
