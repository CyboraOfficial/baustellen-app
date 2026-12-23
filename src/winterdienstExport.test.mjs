import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { berechneMonat, getArbeitsstunden, getNummerVorschlag, getStundenart } from "./winterdienst.mjs";
import { erstelleNachweis, getDateiname, getVorlagenTyp, pruefeVorlage, toExcelDatum } from "./winterdienstExport.mjs";

// Nachgebaute Vorlagen mit erfundenen Werten; echte Vorlagen liegen nur in PocketBase.
const mappe = (zeilen) => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(zeilen);
  sheet["!margins"] = { left: 0.7, right: 0.7, top: 0.7, bottom: 0.7, header: 0.3, footer: 0.3 };
  XLSX.utils.book_append_sheet(workbook, sheet, "Tabelle1");
  return new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }));
};
const posten = (pos, text, anzahl) => [
  [pos, text, null, 1, 46000, 9, 9],
  ...Array.from({ length: anzahl - 1 }, () => ["", "", "", "", "", "", ""])
];
const GESAMT = ["", "", "Gesamt:", 1];
const AUFMASS = mappe([
  ["Musterkunde"], ["Ort:", "Musterort", null, null, null, "Aufmaß-Nr.: ", "XX"], [null, null, null, null, null, null, "Seite 1/3"],
  ["Leistungszeitraum:", null, 46000], ["Pos.", "Bezeichnung", null, "Anzahl", "Datum", "Einzelpreis", "Gesamtpreis"],
  ["1", "Bereitschaftspauschale", null, 1, 46000, 9, 9], [""], ["", "Personalkosten"], [""],
  ...posten("1", "ArbKraft Winterdienst Normalstunde", 4), GESAMT,
  ...posten("2", "ArbKraft Winterdienst Überstunde", 2), GESAMT,
  [null, null, null, null, null, "Aufmaß-Nr.: ", "XX"], [null, null, null, null, null, null, "Seite 2/3"],
  ...posten("3", "ArbKraft Winterdienst Nachtstunde", 1), GESAMT,
  ...posten("4", "ArbKraft Winterdienst Sonntagsstunde", 2), GESAMT,
  ...posten("5", "ArbKraft Winterdienst Feiertagsstunde", 1),
  [""], ["", "Fahrzeugkosten"], [""],
  ...posten("1", "PKW/Kleinbus ohne Fahrer", 4), GESAMT,
  ["2", "LKW bis 7,5 t", null, null, null, 9, 0], ["3", "LKW über 7,5 t", null, null, null, 9, 0],
  ["", "Fahrzeugkosten"], [""],
  ...posten("1", "Streugut", 4), GESAMT,
  ["2", "Kleinmaterialien/Geräte", null, null, null, 1, 0], [""],
  ["", "Unterschrift Auftragnehmer"], [""], ["", "Musterort, den 01.01.2020"]
]);
const STUNDENZETTEL = mappe([
  ["Leistungsnachweis"], ["Monat:", null, 46000], ["Datum", "LV-Position", "Beginn", "Ende", "Streuen", "Streuen und Räumen", "Gesamt"],
  [46000, "Arbtskrft./Monteur", 0.1, 0.2, "", "x", "9 Std."], ["", "Hydr. Mobil-Bagger", "", "", "", "", "9 Std."], ["", "Streusalz 50kg", "", "", "", "", "9 SK"],
  ["Umspannwerke", "Alte Gruppe"], [""], [""], ["Unterschrift Auftraggeber:"], [""], [null, null, ", den", null, null, "Musterort, den 01.01.2020"]
]);
const BETRIEBSSTELLE = mappe([
  ["Objekt:", "Musterstelle"], ["Monat:", 46000], ["Datum", "Anzahl Einsätze", "Streuen", "Streuen und Räumen"],
  [46000, 1, null, "x"], [""], ["Unterschrift Auftraggeber:"], [null, ", den", null, null, "Musterort, den", 46000]
]);
const KONDITION = { bereitschaft: 100, satzNormal: 10, satzUeber: 15, satzSonntag: 20, satzFeiertag: 30, satzFahrzeug: 5, satzSalz: 0.5 };
const standort = { id: "a", nr: "9", name: "Test/Ort", art: "aufmass", konditionen: [KONDITION] };
const einsaetze = (tage, monat = "2026-12") => tage.map((tag) => ({ standort: "a", datum: `${monat}-${String(tag).padStart(2, "0")}`, stunden: 2, salz: 10 }));
const exportiere = (typ, vorlage, daten) => {
  const bytes = erstelleNachweis(XLSX, typ, vorlage, { nummer: "ON12/2627", ausgestellt: new Date(2027, 0, 5), unterschrift: true, ...daten });
  const sheet = XLSX.read(bytes, { cellFormula: true }).Sheets.Tabelle1;
  return { sheet, zeilen: XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "", blankrows: true }) };
};

test("Stundenart folgt dem Kalender und lässt sich überschreiben", () => {
  const art = (datum, stundenart) => getStundenart({ datum, stundenart });
  assert.deepEqual(["2026-12-21", "2026-12-19", "2026-12-20", "2026-12-25", "2027-01-01", "2027-03-29"].map((d) => art(d)),
    ["normal", "ueber", "sonntag", "feiertag", "feiertag", "feiertag"]);
  assert.equal(art("2026-12-20", "nacht"), "nacht");
});

test("Arbeitsstunden aus Beginn und Ende, auch über Mitternacht", () => {
  assert.equal(getArbeitsstunden({ beginn: "07:00", ende: "08:30" }), 1.5);
  assert.equal(getArbeitsstunden({ beginn: "23:00", ende: "01:00" }), 2);
  assert.equal(getArbeitsstunden({ stunden: 3, beginn: "07:00", ende: "08:30" }), 3);
  assert.equal(getArbeitsstunden({ beginn: "07:00" }), 0);
  assert.equal(getNummerVorschlag("2026-02"), "ON02/2526");
  assert.equal(getNummerVorschlag("2026-12"), "ON12/2627");
});

test("Aufmaß: Summe der Datei entspricht der Abrechnung in der App", () => {
  const liste = einsaetze([1, 5, 6, 25, 26]);
  const { zeilen, sheet } = exportiere("aufmass", AUFMASS, { standort, monat: "2026-12", einsaetze: liste });
  const summe = zeilen.slice(5).reduce((wert, zeile) => wert + (Number(zeile[6]) || 0), 0);
  assert.equal(summe, berechneMonat(standort, liste, "2026-12").erloesSumme);
  for (const [ref, zelle] of Object.entries(sheet)) {
    if (/^G\d+$/.test(ref) && zelle.f) assert.equal(zelle.f, `D${ref.slice(1)}*F${ref.slice(1)}`);
  }
  assert.equal(zeilen.filter((z) => z[1] === "ArbKraft Winterdienst Feiertagsstunde").length, 2);
  assert.ok(zeilen.some((z) => z[1] === "Musterort, den 05.01.2027"));
  assert.ok(zeilen.some((z) => z[6] === "ON12/2627"));
});

test("Aufmaß: Voller Monat verliert keinen Tag und Seiten sind durchgezählt", () => {
  const tage = Array.from({ length: 31 }, (_, i) => i + 1);
  const { zeilen } = exportiere("aufmass", AUFMASS, { standort, monat: "2026-12", einsaetze: einsaetze(tage) });
  assert.equal(zeilen.filter((z) => z[1] === "Streugut").length, 31);
  assert.equal(zeilen.filter((z) => z[1] === "PKW/Kleinbus ohne Fahrer").length, 31);
  const seiten = zeilen.map((z) => /^Seite (\d+)\/(\d+)$/.exec(z[6])).filter(Boolean);
  assert.deepEqual(seiten.map((s) => Number(s[1])), seiten.map((_, i) => i + 1));
  assert.ok(seiten.every((s) => Number(s[2]) === seiten.length));
});

test("Aufmaß: Fehlender Preis verhindert den Export", () => {
  const ohne = { ...standort, konditionen: [{ ...KONDITION, satzSonntag: null }] };
  assert.throws(() => exportiere("aufmass", AUFMASS, { standort: ohne, monat: "2026-12", einsaetze: einsaetze([6]) }), /Sonntagsstunde.*kein Preis/);
});

test("Stundenzettel: Einsätze einzeln oder je Umspannwerk als Block", () => {
  const e = (standort, objekt, tag, beginn, ende, baggerStunden, salz) => ({ standort, objekt, datum: `2026-12-${tag}`, beginn, ende, baggerStunden, salz });
  const liste = [
    e("a", "", "02", "07:00", "08:30", 1.5, 3),
    e("b", "A <u.> B", "03", "07:00", "11:00", 4, 2), e("b", "", "03", "11:00", "15:00", 4, 4), e("b", "Alter Name", "04", "07:00", "08:00", 1, 1)
  ];
  const blatt = (id, objekte) => exportiere("stundenzettel", STUNDENZETTEL, {
    monat: "2026-12", standort: { id, name: id, art: "umspannwerk", objekte }, einsaetze: liste
  }).zeilen;
  const einzeln = blatt("a", []);
  assert.deepEqual(einzeln[3].slice(0, 7), [toExcelDatum("2026-12-02"), "Arbtskrft./Monteur", 7 / 24, 8.5 / 24, "", "x", "1,5 Std."]);
  assert.equal(einzeln.filter((z) => z[0] === "Umspannwerke").length, 0);
  assert.equal(einzeln.filter((z) => z[1] === "Arbtskrft./Monteur").length, 1);
  // Nicht mehr gelistete Umspannwerke gehen nicht verloren.
  const block = blatt("b", ["A <u.> B", "C"]);
  assert.deepEqual(block.filter((z) => z[0] === "Umspannwerke").map((z) => z[1]), ["A <u.> B", "Alter Name"]);
  const titel = block.findIndex((z) => z[0] === "Umspannwerke");
  assert.deepEqual(block.slice(titel + 1, titel + 4).map((z) => [z[0], z[6]]), [["", "8 Std."], ["", "8 Std."], ["", "6 SK"]]);
});

test("Betriebsstelle: eine Zeile je Tag, Objekt passt zum Standort", () => {
  const stelle = { id: "b", name: "Musterstelle, Weg 1", art: "einsatz" };
  const e = (tag, leistung, id = "b") => ({ standort: id, datum: `2026-12-${tag}`, leistung });
  const daten = { monat: "2026-12", einsaetze: [e("09", "streuen"), e("02", "raeumen_streuen"), e("09", "raeumen_streuen"), e("05", "streuen", "x")] };
  const { zeilen } = exportiere("betriebsstelle", BETRIEBSSTELLE, { ...daten, standort: stelle });
  assert.equal(zeilen[0][1], "Musterstelle");
  assert.deepEqual(zeilen.slice(3, 5).map((z) => z.slice(0, 4)), [
    [toExcelDatum("2026-12-02"), 1, "", "x"],
    [toExcelDatum("2026-12-09"), 2, "x", "x"]
  ]);
  assert.equal(zeilen.at(-1)[5], toExcelDatum("2027-01-05"));
  assert.equal(exportiere("betriebsstelle", BETRIEBSSTELLE, { ...daten, standort: { ...stelle, name: "Andere" } }).zeilen[0][1], "Andere");
  assert.equal(getVorlagenTyp(stelle), "betriebsstelle");
  assert.equal(getVorlagenTyp({ ...stelle, objekte: ["A", "B"] }), null);
});

test("Unpassende Vorlagen werden abgelehnt", () => {
  assert.doesNotThrow(() => pruefeVorlage(XLSX, "aufmass", AUFMASS));
  assert.doesNotThrow(() => pruefeVorlage(XLSX, "stundenzettel", STUNDENZETTEL));
  assert.doesNotThrow(() => pruefeVorlage(XLSX, "betriebsstelle", BETRIEBSSTELLE));
  assert.throws(() => pruefeVorlage(XLSX, "betriebsstelle", STUNDENZETTEL), /In der Vorlage fehlt/);
  assert.throws(() => pruefeVorlage(XLSX, "stundenzettel", BETRIEBSSTELLE), /In der Vorlage fehlt/);
  assert.throws(() => pruefeVorlage(XLSX, "aufmass", STUNDENZETTEL), /In der Vorlage fehlt/);
  assert.throws(() => pruefeVorlage(XLSX, "aufmass", new TextEncoder().encode("keine Excel-Datei")), /keine gültige Excel-Datei/);
});

test("Dateiname enthält keine unzulässigen Zeichen", () => {
  assert.equal(getDateiname("aufmass", standort, "2026-12"), "Aufmaß Winterdienst Test-Ort Dezember 2026.xlsx");
});
