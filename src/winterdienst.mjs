// Fachlogik für den Winterdienst: Saison, Monatsstatus und Abrechnung.
// Enthält bewusst keine echten Preise oder Firmennamen, die liegen in PocketBase.

import { berechneFeiertageLokal } from "./mastZiel.mjs";

export const STATUS_OPTIONEN = [
  { id: "offen", label: "offen" },
  { id: "aufmass", label: "Aufmaß da" },
  { id: "nachweis", label: "unterschr. Nachweis da" },
  { id: "rechnung", label: "Rechnung gestellt" },
  { id: "erledigt", label: "Erledigt" },
  { id: "kein_einsatz", label: "Kein Einsatz" }
];

export const ARTEN = [
  { id: "einsatz", label: "Preis pro Einsatz" },
  { id: "stationen", label: "Stationen, umgerechnet in Stunden" },
  { id: "umspannwerk", label: "Umspannwerk (Bagger und Salz)" },
  { id: "gutschrift", label: "Gutschrift (Stunden und Salz)" },
  { id: "aufmass", label: "Aufmaß (Stunden nach Wochentag, Fahrzeug, Streugut)" }
];

// Stundenarten des Aufmaßes in der Reihenfolge der Vorlage.
export const STUNDENARTEN = [
  { id: "normal", label: "Normalstunde", preis: "satzNormal" },
  { id: "ueber", label: "Überstunde", preis: "satzUeber" },
  { id: "nacht", label: "Nachtstunde", preis: "satzNacht" },
  { id: "sonntag", label: "Sonntagsstunde", preis: "satzSonntag" },
  { id: "feiertag", label: "Feiertagsstunde", preis: "satzFeiertag" }
];

const LEISTUNG_LABELS = {
  raeumen_streuen: "Räumen und Streuen",
  streuen: "Nur Streuen",
  raeumen: "Räumen",
  aussenbereich: "Außenbereich",
  komplett: "Komplettes Umspannwerk"
};

const LEISTUNGEN_JE_ART = {
  einsatz: ["raeumen_streuen", "streuen"],
  stationen: ["raeumen"],
  umspannwerk: ["aussenbereich", "komplett"],
  gutschrift: ["raeumen_streuen", "streuen"],
  aufmass: ["raeumen_streuen", "streuen"]
};

// Mengenfelder eines Einsatzes je Abrechnungsart.
const MENGENFELDER = {
  anzahl: "Anzahl Stationen",
  stunden: "Stunden",
  baggerStunden: "Hydr. Mobilbagger (Std.)",
  salz: "Salz (Stk.)"
};
const FELDER_JE_ART = {
  einsatz: [],
  stationen: ["anzahl"],
  umspannwerk: ["stunden", "baggerStunden", "salz"],
  gutschrift: ["stunden", "salz"],
  aufmass: ["stunden", "salz"]
};

// Preisfelder je Abrechnungsart; Beträge netto.
const PREISFELDER = {
  einsatz: [
    ["raeumenStreuen", "Räumen und Streuen (€ / Einsatz)"],
    ["streuen", "Nur Streuen (€ / Einsatz)"],
    ["pauschale", "Einsatzpauschale (€ / Monat)"],
    ["schwelle", "Pauschale bei weniger als … Einsätzen"],
    ["kostenEinsatz", "Kosten Subunternehmer (€ / Einsatz)"]
  ],
  stationen: [
    ["stundenJeStation", "Stunden je Station"],
    ["satzStunde", "Stundensatz (€)"],
    ["kostenStation", "Kosten Subunternehmer (€ / Station)"]
  ],
  umspannwerk: [
    ["satzStunde", "Kunde: Arbeitskraft (€ / Std.)"],
    ["satzBagger", "Kunde: Mobilbagger (€ / Std.)"],
    ["satzSalz", "Kunde: Salz (€ / Stk.)"],
    ["kostenAussen", "Subunternehmer: Pauschale Außenbereich (€ / Einsatz)"],
    ["kostenStunde", "Subunternehmer: komplettes Umspannwerk (€ / Std.)"]
  ],
  gutschrift: [
    ["satzStunde", "Stundensatz (€)"],
    ["satzSalz", "Salz (€ / Stk.)"]
  ],
  aufmass: [
    ["bereitschaft", "Bereitschaftspauschale (€ / Monat)"],
    ["satzNormal", "Normalstunde (€)"],
    ["satzUeber", "Überstunde, Samstag (€)"],
    ["satzNacht", "Nachtstunde (€)"],
    ["satzSonntag", "Sonntagsstunde (€)"],
    ["satzFeiertag", "Feiertagsstunde (€)"],
    ["satzFahrzeug", "PKW/Kleinbus ohne Fahrer (€ / Std.)"],
    ["satzSalz", "Streugut (€ / kg)"]
  ]
};

export const PAUSCHALE_MODI = [
  { id: "zusaetzlich", label: "zusätzlich zu den Einsätzen" },
  { id: "statt", label: "anstelle der Einsatzpreise" }
];

const MONAT_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const ABGESCHLOSSEN = new Set(["erledigt", "kein_einsatz"]);
const GESPERRT = new Set(["rechnung", "erledigt"]);

export const getLeistungen = (art) =>
  (LEISTUNGEN_JE_ART[art] || []).map((id) => ({ id, label: LEISTUNG_LABELS[id] }));
export const getLeistungLabel = (id) => LEISTUNG_LABELS[id] || id;
export const getMengenfelder = (art) =>
  (FELDER_JE_ART[art] || []).map((id) => ({ id, label: art === "aufmass" && id === "salz" ? "Streugut (kg)" : MENGENFELDER[id] }));
export const getPreisfelder = (art) =>
  (PREISFELDER[art] || []).map(([id, label]) => ({ id, label }));
export const getStatusLabel = (id) =>
  STATUS_OPTIONEN.find((status) => status.id === id)?.label || STATUS_OPTIONEN[0].label;
export const istAbgeschlossen = (status) => ABGESCHLOSSEN.has(status);
// Nach Rechnungsstellung sollen sich die abgerechneten Einsätze nicht mehr ändern.
export const istGesperrt = (status) => GESPERRT.has(status);

// Zahl aus deutscher oder englischer Schreibweise; leer/ungültig ergibt null.
export const parseZahl = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let text = String(value ?? "").trim();
  if (!text) return null;
  if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
};

const runde = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export const getSaisonStart = (datum = new Date()) =>
  (datum.getMonth() >= 6 ? datum.getFullYear() : datum.getFullYear() - 1);
export const getSaisonLabel = (startjahr) => `${startjahr}/${String((startjahr + 1) % 100).padStart(2, "0")}`;
// November bis April
export const getSaisonMonate = (startjahr) => [
  `${startjahr}-11`, `${startjahr}-12`,
  ...["01", "02", "03", "04"].map((monat) => `${startjahr + 1}-${monat}`)
];
export const getMonatsende = (monat) => {
  const [jahr, m] = monat.split("-").map(Number);
  return `${monat}-${String(new Date(jahr, m, 0).getDate()).padStart(2, "0")}`;
};
export const istSonntag = (datum) => {
  const [jahr, monat, tag] = String(datum).split("-").map(Number);
  return new Date(jahr, monat - 1, tag).getDay() === 0;
};

// Vorschlag nach Kalender (Feiertage NRW); im Einsatz lässt sich die Art überschreiben.
export const getStundenartVorschlag = (datum) => {
  const [jahr, monat, tag] = String(datum).split("-").map(Number);
  if (berechneFeiertageLokal(jahr).includes(datum)) return "feiertag";
  const wochentag = new Date(jahr, monat - 1, tag).getDay();
  return wochentag === 0 ? "sonntag" : wochentag === 6 ? "ueber" : "normal";
};
export const getStundenart = (einsatz) =>
  (STUNDENARTEN.some((art) => art.id === einsatz.stundenart) ? einsatz.stundenart : getStundenartVorschlag(einsatz.datum));

const ZEIT_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const getMinuten = (zeit) =>
  (ZEIT_PATTERN.test(zeit) ? Number(zeit.slice(0, 2)) * 60 + Number(zeit.slice(3)) : null);
// Eingetragene Stunden, sonst aus Beginn und Ende; Ende vor Beginn heißt über Mitternacht.
export const getArbeitsstunden = (einsatz) => {
  if (Number(einsatz.stunden) > 0) return Number(einsatz.stunden);
  const beginn = getMinuten(einsatz.beginn);
  const ende = getMinuten(einsatz.ende);
  return beginn === null || ende === null ? 0 : runde(((ende - beginn + 1440) % 1440) / 60);
};
// Letztes Jahrespaar der Aufmaß-Nummer ist die Saison, die Zahl davor der Kalendermonat.
export const getNummerVorschlag = (monat) => {
  const [jahr, m] = monat.split("-").map(Number);
  const start = m >= 7 ? jahr : jahr - 1;
  return `ON${String(m).padStart(2, "0")}/${String(start % 100).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
};

const parseJson = (value) => {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
};

export const normalizeObjekte = (value) => {
  const liste = parseJson(value);
  return Array.isArray(liste)
    ? [...new Set(liste.map((objekt) => String(objekt ?? "").trim()).filter(Boolean))]
    : [];
};

export const normalizeKonditionen = (value, art) => {
  const liste = parseJson(value);
  if (!Array.isArray(liste)) return [];
  return liste
    .filter((eintrag) => eintrag && typeof eintrag === "object")
    .map((eintrag) => {
      const ergebnis = {
        ab: MONAT_PATTERN.test(eintrag.ab) ? eintrag.ab : "",
        bis: MONAT_PATTERN.test(eintrag.bis) ? eintrag.bis : ""
      };
      for (const { id } of getPreisfelder(art)) {
        const zahl = parseZahl(eintrag[id]);
        ergebnis[id] = zahl !== null && zahl >= 0 ? zahl : null;
      }
      if (art === "einsatz") {
        ergebnis.pauschaleModus = eintrag.pauschaleModus === "statt" ? "statt" : "zusaetzlich";
        ergebnis.pauschaleJeObjekt = eintrag.pauschaleJeObjekt !== false;
      }
      return ergebnis;
    })
    .sort((a, b) => a.ab.localeCompare(b.ab));
};

// Gültiger Preisstand; bei Überschneidungen gewinnt der spätere Beginn.
export const getKondition = (standort, monat) =>
  normalizeKonditionen(standort?.konditionen, standort?.art)
    .filter((k) => (!k.ab || k.ab <= monat) && (!k.bis || monat <= k.bis))
    .pop() || null;

export const normalizeStandort = (value) => {
  const art = ARTEN.some((eintrag) => eintrag.id === value?.art) ? value.art : "einsatz";
  const text = (feld) => String(value?.[feld] ?? "").trim();
  return {
    nr: text("nr"),
    name: text("name"),
    ausgefuehrtVon: text("ausgefuehrtVon"),
    abrechnungsweg: text("abrechnungsweg"),
    nachweis: text("nachweis"),
    art,
    objekte: normalizeObjekte(value?.objekte),
    konditionen: normalizeKonditionen(value?.konditionen, art),
    inaktiv: value?.inaktiv === true
  };
};

export const sortStandorte = (standorte) =>
  [...standorte].sort((a, b) => String(a.nr).localeCompare(String(b.nr), "de", { numeric: true }));

// Prüft eine Importdatei. Wirft einen Fehler mit verständlichem Text.
export const parseStammdaten = (text) => {
  let daten;
  try { daten = JSON.parse(text); } catch { throw new Error("Die Datei ist keine gültige JSON-Datei."); }
  if (!Array.isArray(daten?.standorte) || daten.standorte.length === 0) {
    throw new Error("Die Datei enthält keine Winterdienst-Standorte.");
  }
  if (daten.standorte.some((standort) => !ARTEN.some((art) => art.id === standort?.art))) {
    throw new Error("Mindestens ein Standort hat keine gültige Abrechnungsart.");
  }
  const standorte = daten.standorte.map(normalizeStandort);
  if (standorte.some((standort) => !standort.nr || !standort.name)) {
    throw new Error("Mindestens ein Standort hat keine Nummer oder keinen Namen.");
  }
  if (new Set(standorte.map((standort) => standort.nr)).size !== standorte.length) {
    throw new Error("Eine Standortnummer kommt mehrfach vor.");
  }
  return standorte;
};

const summe = (liste, feld) => liste.reduce((wert, eintrag) => wert + (Number(eintrag[feld]) || 0), 0);

// Abrechnung eines Standorts für einen Monat (netto). preis/betrag sind null,
// wenn kein Preis hinterlegt ist; dann ist die Abrechnung nicht vollständig.
export function berechneMonat(standort, alleEinsaetze, monat) {
  const einsaetze = alleEinsaetze.filter((e) => e.standort === standort.id && String(e.datum).startsWith(monat));
  const k = getKondition(standort, monat);
  const erloese = [];
  const kosten = [];
  const hinweise = [];
  const add = (liste, text, menge, einheit, preis) => {
    if (!menge) return;
    const wert = preis ?? null;
    liste.push({ text, menge: runde(menge), einheit, preis: wert, betrag: wert === null ? null : runde(menge * wert) });
  };
  const mit = (leistung) => einsaetze.filter((e) => e.leistung === leistung);

  if (einsaetze.length > 0 && !k) hinweise.push("Für diesen Monat ist kein Preisstand hinterlegt.");

  if (standort.art === "einsatz") {
    const objekte = normalizeObjekte(standort.objekte);
    const jeObjekt = objekte.length > 0 && k?.pauschaleJeObjekt !== false;
    const gruppen = new Map();
    for (const einsatz of einsaetze) {
      const key = jeObjekt ? einsatz.objekt || "Ohne Adresse" : "";
      gruppen.set(key, [...(gruppen.get(key) || []), einsatz]);
    }
    for (const [objekt, liste] of gruppen) {
      const zusatz = objekt ? ` – ${objekt}` : "";
      const pauschal = k?.pauschale > 0 && k?.schwelle > 0 && liste.length < k.schwelle;
      if (!pauschal || k.pauschaleModus !== "statt") {
        add(erloese, `Räumen und Streuen${zusatz}`, liste.filter((e) => e.leistung === "raeumen_streuen").length, "Einsatz", k?.raeumenStreuen);
        add(erloese, `Nur Streuen${zusatz}`, liste.filter((e) => e.leistung === "streuen").length, "Einsatz", k?.streuen);
      }
      if (pauschal) {
        add(erloese, `Einsatzpauschale (${liste.length} von mind. ${k.schwelle} Einsätzen)${zusatz}`, 1, "Monat", k.pauschale);
      }
    }
    if (k?.kostenEinsatz != null) add(kosten, "Subunternehmer", einsaetze.length, "Einsatz", k.kostenEinsatz);
  }

  if (standort.art === "stationen") {
    const stationen = summe(einsaetze, "anzahl");
    if (k && k.stundenJeStation === null) hinweise.push("Stunden je Station fehlen im Preisstand.");
    else add(erloese, `Räumen (${stationen} Stationen)`, stationen * (k?.stundenJeStation ?? 0), "Std.", k?.satzStunde);
    if (k?.kostenStation != null) add(kosten, "Subunternehmer", stationen, "Station", k.kostenStation);
  }

  if (standort.art === "umspannwerk") {
    for (const leistung of LEISTUNGEN_JE_ART.umspannwerk) {
      const liste = mit(leistung);
      const label = LEISTUNG_LABELS[leistung];
      // Der Kunde zahlt nach Stunden und Mengen; Pauschalen gelten nur für den Subunternehmer.
      add(erloese, `${label}: Arbeitskraft`, liste.reduce((wert, e) => wert + getArbeitsstunden(e), 0), "Std.", k?.satzStunde);
      add(erloese, `${label}: Hydr. Mobilbagger`, summe(liste, "baggerStunden"), "Std.", k?.satzBagger);
      add(erloese, `${label}: Salz`, summe(liste, "salz"), "Stk.", k?.satzSalz);
    }
    if (k?.kostenAussen != null) add(kosten, "Subunternehmer Außenbereich, pauschal", mit("aussenbereich").length, "Einsatz", k.kostenAussen);
    if (k?.kostenStunde != null) add(kosten, "Subunternehmer komplettes Umspannwerk", mit("komplett").reduce((wert, e) => wert + getArbeitsstunden(e), 0), "Std.", k.kostenStunde);
    const ohneZeit = einsaetze.filter((e) => getArbeitsstunden(e) === 0).length;
    if (ohneZeit > 0) hinweise.push(`Bei ${ohneZeit} ${ohneZeit === 1 ? "Einsatz" : "Einsätzen"} fehlen Beginn und Ende – die Arbeitskraft wird dafür nicht berechnet.`);
    if (mit("komplett").length > 0) hinweise.push("Einsätze im Umspannwerk auf der Rechnung extra ausweisen.");
  }

  if (standort.art === "gutschrift") {
    add(erloese, "Einsatzstunden", summe(einsaetze, "stunden"), "Std.", k?.satzStunde);
    add(erloese, "Salz", summe(einsaetze, "salz"), "Stk.", k?.satzSalz);
  }

  if (standort.art === "aufmass" && einsaetze.length > 0) {
    add(erloese, "Bereitschaftspauschale", k?.bereitschaft === 0 ? 0 : 1, "Monat", k?.bereitschaft);
    for (const { id, label, preis } of STUNDENARTEN) {
      add(erloese, label, summe(einsaetze.filter((e) => getStundenart(e) === id), "stunden"), "Std.", k?.[preis]);
    }
    add(erloese, "PKW/Kleinbus ohne Fahrer", summe(einsaetze, "stunden"), "Std.", k?.satzFahrzeug);
    add(erloese, "Streugut", summe(einsaetze, "salz"), "kg", k?.satzSalz);
  }

  const sonntage = einsaetze.filter((e) => istSonntag(e.datum)).length;
  if (sonntage > 0 && standort.art !== "aufmass") hinweise.push(`${sonntage} ${sonntage === 1 ? "Einsatz" : "Einsätze"} am Sonntag – Zuschläge prüfen.`);
  const ohnePreis = [...erloese, ...kosten].some((position) => position.betrag === null);
  if (ohnePreis && k) hinweise.push("Für mindestens eine Position ist kein Preis hinterlegt.");

  return {
    anzahl: einsaetze.length,
    erloese,
    kosten,
    erloesSumme: runde(summe(erloese, "betrag")),
    kostenSumme: runde(summe(kosten, "betrag")),
    vollstaendig: !ohnePreis && !(einsaetze.length > 0 && !k),
    hinweise
  };
}

// Anteil abgeschlossener Einträge ("Erledigt" oder "Kein Einsatz") in Prozent.
export const berechneFortschritt = (statusListe) =>
  (statusListe.length === 0 ? 0 : Math.round((statusListe.filter(istAbgeschlossen).length / statusListe.length) * 100));
