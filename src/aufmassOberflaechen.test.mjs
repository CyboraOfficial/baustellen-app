import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addMontageGrabenPositionen } from "./aufmassGraben.mjs";
import {
  getMuellerSurfaceCategoryName, migrateGrabenSurfaces, normalizeGrabenSurfaces
} from "./aufmassOberflaechen.mjs";

test("Grabenoberflächen behalten Typen und Längen nach Speichern und Laden", () => {
  const entries = [
    { id: "p", typ: "Platten", laenge: "3" },
    { id: "f", typ: "AsphaltFahrbahn", laenge: "10,5" },
    { id: "g", typ: "AsphaltGehweg", laenge: "7" },
    { id: "alt", typ: "Grass", laenge: "2" }
  ];
  assert.deepEqual(normalizeGrabenSurfaces(JSON.parse(JSON.stringify(entries))), entries);
});

test("Bisherige Graben-Asphaltwerte werden als Fahrbahn übernommen", () => {
  const entries = [
    { id: "a", typ: "Asphalt", laenge: "5" },
    { id: "b", typ: "Asphalt / Bitum", laenge: "2,5" }
  ];
  assert.deepEqual(normalizeGrabenSurfaces(entries), [
    { id: "a", typ: "AsphaltFahrbahn", laenge: "5" },
    { id: "b", typ: "AsphaltFahrbahn", laenge: "2,5" }
  ]);
  const legacy = migrateGrabenSurfaces([], "Asphalt", "12,5");
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].typ, "AsphaltFahrbahn");
  assert.equal(legacy[0].laenge, "12,5");
  assert.deepEqual(migrateGrabenSurfaces([], "Grass", "12"), []);
});

test("Fahrbahn und Gehweg bleiben in ANS, ÄND, ABR und ERW getrennt", () => {
  for (const suffix of ["(ANS)", "(ÄND)", "(ABR)", "(ERW)"]) {
    assert.equal(getMuellerSurfaceCategoryName("AsphaltFahrbahn", suffix, "Graben"), `Graben Asphalt Fahrbahn ${suffix}`);
    assert.equal(getMuellerSurfaceCategoryName("AsphaltGehweg", suffix, "Graben"), `Graben Asphalt Gehweg ${suffix}`);
    assert.equal(getMuellerSurfaceCategoryName("Platten", suffix, "Graben"), `Graben Platten / Pflaster ${suffix}`);
  }
  assert.equal(getMuellerSurfaceCategoryName("Grass", "(ANS)", "Graben"), null);
  assert.equal(getMuellerSurfaceCategoryName("Asphalt", "(ANS)", "Montagegrube"), "Graben Asphalt / Bitum (ANS)");
});

test("Kurze Asphaltteilstücke eines Grabens über 25 m werden getrennt unter ERW abgerechnet", () => {
  const data = { grabenAns: { total: 0, items: [] }, grabenErw: { total: 0, items: [] } };
  const areas = {};
  const entries = normalizeGrabenSurfaces([
    { typ: "AsphaltFahrbahn", laenge: "12" },
    { typ: "AsphaltGehweg", laenge: "14" }
  ]);
  addMontageGrabenPositionen({ grabenTiefeBreite: "26" }, "Mast 1", data, entries,
    (type, length, width, suffix, detail) => {
      const category = getMuellerSurfaceCategoryName(type, suffix, detail);
      areas[category] = (areas[category] || 0) + length * width;
    });
  assert.deepEqual(areas, {
    "Graben Asphalt Fahrbahn (ERW)": 6,
    "Graben Asphalt Gehweg (ERW)": 7
  });
  assert.equal(data.grabenErw.total, 26);
  assert.equal(data.grabenAns.total, 0);
});
