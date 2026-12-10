import test from "node:test";
import assert from "node:assert/strict";
import {
  berechneFeiertageLokal,
  parseFeiertageApiAntwort,
  ladeFeiertage,
  arbeitstageJeMonat,
  getArbeitstage,
  getZielFuerJahr,
  normalizeMastZielSettings,
  zaehleGestellteMastenJeMonat,
  berechneMastZiel
} from "./mastZiel.mjs";

const NRW_2026_API = {
  "Neujahrstag": { datum: "2026-01-01", hinweis: "" },
  "Karfreitag": { datum: "2026-04-03", hinweis: "" },
  "Ostermontag": { datum: "2026-04-06", hinweis: "" },
  "Tag der Arbeit": { datum: "2026-05-01", hinweis: "" },
  "Christi Himmelfahrt": { datum: "2026-05-14", hinweis: "" },
  "Pfingstmontag": { datum: "2026-05-25", hinweis: "" },
  "Fronleichnam": { datum: "2026-06-04", hinweis: "" },
  "Tag der Deutschen Einheit": { datum: "2026-10-03", hinweis: "" },
  "Allerheiligen": { datum: "2026-11-01", hinweis: "" },
  "1. Weihnachtstag": { datum: "2026-12-25", hinweis: "" },
  "2. Weihnachtstag": { datum: "2026-12-26", hinweis: "" }
};

test("Lokale Feiertage NRW 2026 entsprechen der Feiertage-API", () => {
  assert.deepEqual(berechneFeiertageLokal(2026, "NW"), parseFeiertageApiAntwort(NRW_2026_API, 2026));
});

test("Arbeitstage NRW 2026", () => {
  const feiertage = berechneFeiertageLokal(2026, "NW");
  assert.equal(getArbeitstage(2026, feiertage).length, 253);
  const monate = arbeitstageJeMonat(2026, feiertage);
  assert.equal(monate[0], 21);
  assert.equal(monate.reduce((a, b) => a + b, 0), 253);
});

test("API-Antwort wird streng geprüft", () => {
  assert.equal(parseFeiertageApiAntwort(null, 2026), null);
  assert.equal(parseFeiertageApiAntwort([], 2026), null);
  assert.equal(parseFeiertageApiAntwort({ a: { datum: "<script>" } }, 2026), null);
  const fremdesJahr = parseFeiertageApiAntwort({ ...NRW_2026_API, x: { datum: "2025-12-24" }, y: { datum: "2026-02-31" } }, 2026);
  assert.equal(fremdesJahr.length, 11);
});

test("Feiertage: Internet mit Cache, Fallback bei Fehler", async () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: true, json: async () => NRW_2026_API }; };

  const erst = await ladeFeiertage(2026, "NW", { fetchImpl, storage });
  assert.equal(erst.quelle, "internet");
  assert.equal(erst.feiertage.length, 11);
  const zweit = await ladeFeiertage(2026, "NW", { fetchImpl, storage });
  assert.equal(zweit.quelle, "internet");
  assert.equal(calls, 1);

  const fehler = await ladeFeiertage(2027, "NW", { fetchImpl: async () => { throw new Error("offline"); }, storage });
  assert.equal(fehler.quelle, "lokal");
  assert.deepEqual(fehler.feiertage, berechneFeiertageLokal(2027, "NW"));

  const ungueltig = await ladeFeiertage(2027, "NW", { fetchImpl: async () => ({ ok: true, json: async () => ({ foo: 1 }) }), storage });
  assert.equal(ungueltig.quelle, "lokal");
});

test("Ziel wird in Folgejahre übernommen, bis ein neues gesetzt ist", () => {
  const ziele = { "2025": 500, "2027": 700 };
  assert.equal(getZielFuerJahr(ziele, 2024), 0);
  assert.equal(getZielFuerJahr(ziele, 2025), 500);
  assert.equal(getZielFuerJahr(ziele, 2026), 500);
  assert.equal(getZielFuerJahr(ziele, 2030), 700);
});

test("Einstellungen werden bereinigt", () => {
  assert.deepEqual(
    normalizeMastZielSettings({ bundesland: "xx", ziele: { "2026": "600", "abc": 5, "2027": -1, "2028": 12.6 } }),
    { bundesland: "NW", ziele: { "2026": 600, "2028": 13 } }
  );
});

test("Gestellte Masten werden je Monat gezählt", () => {
  const rows = [
    { reportingDate: "2026-01-15", montageCount: 3 },
    { reportingDate: "2026-01-20", montageCount: 2 },
    { reportingDate: "2026-03-01", montageCount: 4 },
    { reportingDate: "2025-12-31", montageCount: 9 },
    { reportingDate: "", montageCount: 9 }
  ];
  const monate = zaehleGestellteMastenJeMonat(rows, 2026);
  assert.equal(monate[0], 5);
  assert.equal(monate[2], 4);
  assert.equal(monate.reduce((a, b) => a + b, 0), 9);
});

test("Soll, Verzug und nötige Masten pro Tag", () => {
  const feiertage = berechneFeiertageLokal(2026, "NW");
  const gestelltJeMonat = Array(12).fill(0);
  gestelltJeMonat[0] = 10;
  // 1. Februar 2026: Januar (21 Arbeitstage) ist abgeschlossen
  const r = berechneMastZiel({ jahr: 2026, ziel: 253, feiertage, gestelltJeMonat, heute: "2026-02-01" });
  assert.equal(r.sollProTag, 1);
  assert.equal(r.arbeitstageVergangen, 21);
  assert.equal(r.arbeitstageVerbleibend, 232);
  assert.equal(r.sollBisHeute, 21);
  assert.equal(r.differenz, -11);
  assert.equal(r.nochZuStellen, 243);
  assert.equal(r.proTagNoetig, Math.round((243 / 232) * 100) / 100);
  assert.equal(r.monate[0].soll, 21);
  assert.equal(r.monate[0].differenz, -11);

  const vergangen = berechneMastZiel({ jahr: 2026, ziel: 253, feiertage, gestelltJeMonat, heute: "2027-03-01" });
  assert.equal(vergangen.arbeitstageVerbleibend, 0);
  assert.equal(vergangen.proTagNoetig, null);
  assert.equal(vergangen.sollBisHeute, 253);
});
