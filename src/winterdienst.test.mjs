import test from "node:test";
import assert from "node:assert/strict";
import {
  berechneFortschritt,
  berechneMonat,
  getKondition,
  getMonatsende,
  getSaisonLabel,
  getSaisonMonate,
  getSaisonStart,
  istSonntag,
  parseStammdaten,
  parseZahl,
  sortStandorte
} from "./winterdienst.mjs";

// Alle Preise sind erfundene Testwerte.
const einsaetze = (anzahl, leistung = "raeumen_streuen", extra = {}) =>
  Array.from({ length: anzahl }, (_, i) => ({ standort: "s", datum: `2026-12-${String(i + 7).padStart(2, "0")}`, leistung, ...extra }));
const standort = (art, kondition, extra = {}) => ({ id: "s", art, konditionen: [kondition], ...extra });
const PRO_EINSATZ = { raeumenStreuen: 100, streuen: 40, pauschale: 50, schwelle: 5 };

test("Saison läuft von November bis April", () => {
  assert.deepEqual(getSaisonMonate(2026), ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"]);
  assert.equal(getSaisonLabel(2026), "2026/27");
  assert.equal(getSaisonLabel(2099), "2099/00");
  assert.equal(getSaisonStart(new Date(2027, 3, 30)), 2026);
  assert.equal(getSaisonStart(new Date(2026, 10, 1)), 2026);
  assert.equal(getMonatsende("2028-02"), "2028-02-29");
});

test("Zahlen in deutscher Schreibweise", () => {
  assert.equal(parseZahl("1.234,50"), 1234.5);
  assert.equal(parseZahl("0.5"), 0.5);
  assert.equal(parseZahl(""), null);
  assert.equal(parseZahl("abc"), null);
});

test("Pauschale greift unter der Schwelle zusätzlich, ab der Schwelle nicht", () => {
  const s = standort("einsatz", PRO_EINSATZ);
  assert.equal(berechneMonat(s, einsaetze(4), "2026-12").erloesSumme, 450);
  assert.equal(berechneMonat(s, einsaetze(5), "2026-12").erloesSumme, 500);
  assert.equal(berechneMonat(s, einsaetze(0), "2026-12").erloesSumme, 0);
});

test("Pauschale anstelle der Einsatzpreise", () => {
  const s = standort("einsatz", { ...PRO_EINSATZ, pauschaleModus: "statt" });
  assert.equal(berechneMonat(s, einsaetze(4), "2026-12").erloesSumme, 50);
  assert.equal(berechneMonat(s, einsaetze(5, "streuen"), "2026-12").erloesSumme, 200);
});

test("Pauschale je Adresse oder einmal je Standort", () => {
  const liste = [...einsaetze(3, "streuen", { objekt: "A" }), ...einsaetze(3, "streuen", { objekt: "B" })];
  const objekte = ["A", "B"];
  assert.equal(berechneMonat(standort("einsatz", PRO_EINSATZ, { objekte }), liste, "2026-12").erloesSumme, 340);
  assert.equal(berechneMonat(standort("einsatz", { ...PRO_EINSATZ, pauschaleJeObjekt: false }, { objekte }), liste, "2026-12").erloesSumme, 240);
});

test("Stationen werden in Stunden umgerechnet", () => {
  const s = standort("stationen", { stundenJeStation: 0.5, satzStunde: 80, kostenStation: 30 });
  const m = berechneMonat(s, einsaetze(2, "raeumen", { anzahl: 5 }), "2026-12");
  assert.equal(m.erloese[0].menge, 5);
  assert.equal(m.erloesSumme, 400);
  assert.equal(m.kostenSumme, 300);
});

test("Umspannwerk trennt Außenbereich und komplettes Umspannwerk", () => {
  const s = standort("umspannwerk", { satzStunde: 50, satzBagger: 40, satzSalz: 10, kostenAussen: 30, kostenStunde: 60 });
  const m = berechneMonat(s, [
    ...einsaetze(1, "aussenbereich", { beginn: "07:00", ende: "08:15", baggerStunden: 1.25, salz: 1.5 }),
    ...einsaetze(1, "komplett", { stunden: 3.25, baggerStunden: 3.5, salz: 3 })
  ], "2026-12");
  assert.equal(m.kostenSumme, 225);
  assert.deepEqual(m.erloese.map((p) => p.menge), [1.25, 1.25, 1.5, 3.25, 3.5, 3]);
  assert.equal(m.erloesSumme, 460);
  assert.equal(m.vollstaendig, true);
  assert.match(berechneMonat(s, einsaetze(1, "aussenbereich", { salz: 1 }), "2026-12").hinweise.join(), /fehlen Beginn und Ende/);
});

test("Befristete Preise gelten nicht über das Ende hinaus", () => {
  const s = standort("einsatz", { ...PRO_EINSATZ, ab: "2026-01", bis: "2026-12" });
  assert.equal(getKondition(s, "2026-12").raeumenStreuen, 100);
  assert.equal(getKondition(s, "2027-01"), null);
  const m = berechneMonat(s, [{ standort: "s", datum: "2027-01-05", leistung: "streuen" }], "2027-01");
  assert.equal(m.vollstaendig, false);
  assert.equal(m.erloesSumme, 0);
  assert.match(m.hinweise[0], /kein Preisstand/);
});

test("Neuer Preisstand ändert ältere Monate nicht", () => {
  const s = { id: "s", art: "einsatz", konditionen: [{ ab: "2027-01", streuen: 60 }, { ab: "", streuen: 40 }] };
  assert.equal(getKondition(s, "2026-12").streuen, 40);
  assert.equal(getKondition(s, "2027-01").streuen, 60);
});

test("Sonntage werden erkannt und fremde Einsätze ignoriert", () => {
  assert.equal(istSonntag("2026-12-20"), true);
  assert.equal(istSonntag("2026-12-21"), false);
  const m = berechneMonat(standort("einsatz", PRO_EINSATZ), [
    { standort: "anderer", datum: "2026-12-20", leistung: "streuen" },
    { standort: "s", datum: "2026-11-20", leistung: "streuen" }
  ], "2026-12");
  assert.equal(m.anzahl, 0);
});

test("Fortschritt zählt Erledigt und Kein Einsatz", () => {
  assert.equal(berechneFortschritt(["erledigt", "kein_einsatz", "offen", "rechnung"]), 50);
  assert.equal(berechneFortschritt([]), 0);
});

test("Import prüft die Datei", () => {
  const gueltig = { nr: "10", name: "Test", art: "einsatz", konditionen: [{ streuen: "4,50" }] };
  assert.equal(parseStammdaten(JSON.stringify({ standorte: [gueltig] }))[0].konditionen[0].streuen, 4.5);
  assert.throws(() => parseStammdaten("{"), /JSON/);
  assert.throws(() => parseStammdaten("{}"), /keine Winterdienst-Standorte/);
  assert.throws(() => parseStammdaten(JSON.stringify({ standorte: [gueltig, gueltig] })), /mehrfach/);
  assert.throws(() => parseStammdaten(JSON.stringify({ standorte: [{ ...gueltig, art: "x" }] })), /Abrechnungsart/);
});

test("Standorte sind natürlich sortiert", () => {
  assert.deepEqual(sortStandorte([{ nr: "10" }, { nr: "2b" }, { nr: "2a" }, { nr: "1" }]).map((s) => s.nr), ["1", "2a", "2b", "10"]);
});
