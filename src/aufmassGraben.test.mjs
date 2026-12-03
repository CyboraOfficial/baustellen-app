import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addMontageGrabenPositionen } from "./aufmassGraben.mjs";

test("Montagegräben und alle zugehörigen Oberflächen folgen der 25-m-Grenze je Mast", () => {
  const data = {
    grabenAns: { total: 0, items: [] },
    grabenErw: { total: 0, items: [] }
  };
  const surfaces = [];
  const addSurface = (...args) => surfaces.push(args);

  addMontageGrabenPositionen(
    { grabenTiefeBreite: "25" }, "Mast 1", data,
    [{ typ: "Pflaster", laenge: "25" }], addSurface
  );
  addMontageGrabenPositionen(
    { grabenTiefeBreite: "25,01" }, "Mast 2", data,
    [{ typ: "Pflaster", laenge: "10,5" }, { typ: "Asphalt", laenge: "14,51" }], addSurface
  );
  addMontageGrabenPositionen(
    { grabenTiefeBreite: "1" }, "Mast 3", data,
    [{ typ: "Asphalt", laenge: "1" }], addSurface
  );

  assert.deepEqual(data.grabenAns, {
    total: 26,
    items: [{ label: "Mast 1", val: 25 }, { label: "Mast 3", val: 1 }]
  });
  assert.deepEqual(data.grabenErw, {
    total: 25.01,
    items: [{ label: "Mast 2", val: 25.01 }]
  });
  assert.deepEqual(surfaces, [
    ["Pflaster", 25, 0.5, "(ANS)", "Graben"],
    ["Pflaster", 10.5, 0.5, "(ERW)", "Graben"],
    ["Asphalt", 14.51, 0.5, "(ERW)", "Graben"],
    ["Asphalt", 1, 0.5, "(ANS)", "Graben"]
  ]);
});

test("Leere Grabenlängen und Oberflächen behalten das bisherige ANS-Verhalten", () => {
  const data = { grabenAns: { total: 0, items: [] }, grabenErw: { total: 0, items: [] } };
  const surfaces = [];
  addMontageGrabenPositionen(
    { grabenTiefeBreite: "" }, "Mast 1", data,
    [{ typ: "Pflaster", laenge: "" }, { typ: "Asphalt", laenge: "2" }],
    (...args) => surfaces.push(args)
  );
  assert.equal(data.grabenAns.total, 0);
  assert.equal(data.grabenErw.total, 0);
  assert.deepEqual(surfaces, [["Asphalt", 2, 0.5, "(ANS)", "Graben"]]);
});
