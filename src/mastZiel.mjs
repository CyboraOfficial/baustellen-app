// Masten-Ziel je Jahr: Arbeitstage, Soll/Ist, Verzug und nötige Masten pro Tag (Issue #124).

export const BUNDESLAENDER = [
  { code: "BW", label: "Baden-Württemberg" },
  { code: "BY", label: "Bayern" },
  { code: "BE", label: "Berlin" },
  { code: "BB", label: "Brandenburg" },
  { code: "HB", label: "Bremen" },
  { code: "HH", label: "Hamburg" },
  { code: "HE", label: "Hessen" },
  { code: "MV", label: "Mecklenburg-Vorpommern" },
  { code: "NI", label: "Niedersachsen" },
  { code: "NW", label: "Nordrhein-Westfalen" },
  { code: "RP", label: "Rheinland-Pfalz" },
  { code: "SL", label: "Saarland" },
  { code: "SN", label: "Sachsen" },
  { code: "ST", label: "Sachsen-Anhalt" },
  { code: "SH", label: "Schleswig-Holstein" },
  { code: "TH", label: "Thüringen" }
];

export const DEFAULT_BUNDESLAND = "NW";
export const MAST_ZIEL_SETTINGS_KEY = "mastZiel";
const FEIERTAGE_API_URL = "https://feiertage-api.de/api/";
const CACHE_PREFIX = "feiertage:v1:";

export const normalizeBundesland = (value) => {
  const code = String(value || "").trim().toUpperCase();
  return BUNDESLAENDER.some((land) => land.code === code) ? code : DEFAULT_BUNDESLAND;
};

const isValidYear = (jahr) => Number.isInteger(jahr) && jahr >= 2000 && jahr <= 2100;

const toIso = (date) => date.toISOString().slice(0, 10);

const addDays = (date, days) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days));

// Gaußsche Osterformel (anonymer gregorianischer Algorithmus)
export const getOstersonntag = (jahr) => {
  const a = jahr % 19;
  const b = Math.floor(jahr / 100);
  const c = jahr % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31);
  const tag = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(jahr, monat - 1, tag));
};

// Lokale Berechnung als Rückfall, falls die Feiertage-API nicht erreichbar ist.
export const berechneFeiertageLokal = (jahr, bundesland = DEFAULT_BUNDESLAND) => {
  const land = normalizeBundesland(bundesland);
  const ostern = getOstersonntag(jahr);
  const fix = (monat, tag) => new Date(Date.UTC(jahr, monat - 1, tag));
  const inLand = (...laender) => laender.includes(land);
  const tage = [
    fix(1, 1),
    addDays(ostern, -2),
    addDays(ostern, 1),
    fix(5, 1),
    addDays(ostern, 39),
    addDays(ostern, 50),
    fix(10, 3),
    fix(12, 25),
    fix(12, 26)
  ];

  if (inLand("BW", "BY", "ST")) tage.push(fix(1, 6));
  if ((land === "BE" && jahr >= 2019) || (land === "MV" && jahr >= 2023)) tage.push(fix(3, 8));
  if (inLand("BW", "BY", "HE", "NW", "RP", "SL")) tage.push(addDays(ostern, 60));
  if (inLand("SL")) tage.push(fix(8, 15));
  if (land === "TH" && jahr >= 2019) tage.push(fix(9, 20));
  if (inLand("BB", "MV", "SN", "ST", "TH") || (inLand("HB", "HH", "NI", "SH") && jahr >= 2018)) tage.push(fix(10, 31));
  if (inLand("BW", "BY", "NW", "RP", "SL")) tage.push(fix(11, 1));
  if (land === "SN") {
    // Buß- und Bettag: Mittwoch vor dem 23. November
    const nov23 = fix(11, 23);
    const diff = ((nov23.getUTCDay() - 3 + 7) % 7) || 7;
    tage.push(addDays(nov23, -diff));
  }

  return Array.from(new Set(tage.map(toIso))).sort();
};

// Antwort der Feiertage-API streng prüfen: nur gültige ISO-Daten aus dem angefragten Jahr.
export const parseFeiertageApiAntwort = (data, jahr) => {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const daten = [];
  for (const eintrag of Object.values(data)) {
    const datum = typeof eintrag?.datum === "string" ? eintrag.datum : "";
    const match = datum.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match || Number(match[1]) !== jahr) continue;
    const date = new Date(Date.UTC(jahr, Number(match[2]) - 1, Number(match[3])));
    if (toIso(date) !== datum) continue;
    daten.push(datum);
  }
  if (daten.length < 5) return null;
  return Array.from(new Set(daten)).sort();
};

const getStorage = () => {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
};

// Feiertage aus dem Internet laden (feiertage-api.de), je Jahr/Land zwischenspeichern,
// bei Fehler oder offline lokal berechnen.
export const ladeFeiertage = async (jahr, bundesland = DEFAULT_BUNDESLAND, { fetchImpl = globalThis.fetch, storage = getStorage() } = {}) => {
  const land = normalizeBundesland(bundesland);
  if (!isValidYear(jahr)) return { feiertage: [], quelle: "lokal" };
  const cacheKey = `${CACHE_PREFIX}${jahr}:${land}`;

  try {
    const cached = storage?.getItem(cacheKey);
    if (cached) {
      const parsed = parseFeiertageApiAntwort(JSON.parse(cached), jahr);
      if (parsed) return { feiertage: parsed, quelle: "internet" };
    }
  } catch {
    // defekter Cache wird ignoriert
  }

  if (typeof fetchImpl === "function") {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      const url = `${FEIERTAGE_API_URL}?jahr=${jahr}&nur_land=${land}`;
      const response = await fetchImpl(url, { signal: controller?.signal, credentials: "omit" });
      if (response?.ok) {
        const data = await response.json();
        const parsed = parseFeiertageApiAntwort(data, jahr);
        if (parsed) {
          try {
            storage?.setItem(cacheKey, JSON.stringify(Object.fromEntries(parsed.map((datum, i) => [String(i), { datum }]))));
          } catch {
            // Speicher voll oder nicht verfügbar
          }
          return { feiertage: parsed, quelle: "internet" };
        }
      }
    } catch {
      // offline oder blockiert -> lokale Berechnung
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return { feiertage: berechneFeiertageLokal(jahr, land), quelle: "lokal" };
};

// Liste aller Arbeitstage (Mo–Fr ohne Feiertage) als ISO-Datum.
export const getArbeitstage = (jahr, feiertage = []) => {
  const frei = new Set(feiertage);
  const tage = [];
  for (let date = new Date(Date.UTC(jahr, 0, 1)); date.getUTCFullYear() === jahr; date = addDays(date, 1)) {
    const wochentag = date.getUTCDay();
    const iso = toIso(date);
    if (wochentag !== 0 && wochentag !== 6 && !frei.has(iso)) tage.push(iso);
  }
  return tage;
};

export const arbeitstageJeMonat = (jahr, feiertage = []) => {
  const monate = Array(12).fill(0);
  getArbeitstage(jahr, feiertage).forEach((iso) => {
    monate[Number(iso.slice(5, 7)) - 1] += 1;
  });
  return monate;
};

// Eigenes Ziel des Jahres, sonst das letzte frühere Jahresziel.
export const getZielFuerJahr = (ziele, jahr) => {
  if (!ziele || typeof ziele !== "object") return 0;
  const jahre = Object.keys(ziele)
    .map(Number)
    .filter((j) => Number.isInteger(j) && j <= jahr && Number(ziele[j]) > 0)
    .sort((a, b) => b - a);
  return jahre.length ? Number(ziele[jahre[0]]) : 0;
};

export const normalizeMastZielSettings = (data) => {
  const ziele = {};
  const rawZiele = data && typeof data.ziele === "object" && !Array.isArray(data.ziele) ? data.ziele : {};
  Object.entries(rawZiele).forEach(([jahr, wert]) => {
    const j = Number(jahr);
    const ziel = Math.round(Number(wert));
    if (isValidYear(j) && Number.isFinite(ziel) && ziel > 0 && ziel <= 100000) ziele[String(j)] = ziel;
  });
  return { bundesland: normalizeBundesland(data?.bundesland), ziele };
};

// Gestellte Masten je Monat eines Jahres aus den Nachkalkulations-Zeilen.
export const zaehleGestellteMastenJeMonat = (rows, jahr) => {
  const monate = Array(12).fill(0);
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const datum = String(row?.reportingDate || "");
    if (Number(datum.slice(0, 4)) !== jahr) return;
    const monat = Number(datum.slice(5, 7));
    if (monat < 1 || monat > 12) return;
    monate[monat - 1] += Number(row?.montageCount) || 0;
  });
  return monate;
};

const round1 = (value) => Math.round(value * 10) / 10;

// heute: ISO-Datum. Abgeschlossene Arbeitstage = vor heute, verbleibend = ab heute.
export const berechneMastZiel = ({ jahr, ziel, feiertage = [], gestelltJeMonat = [], heute }) => {
  const arbeitstage = getArbeitstage(jahr, feiertage);
  const arbeitstageGesamt = arbeitstage.length;
  const zielWert = Math.max(0, Number(ziel) || 0);
  const sollProTag = arbeitstageGesamt > 0 ? zielWert / arbeitstageGesamt : 0;
  const heuteIso = String(heute || "").slice(0, 10);

  const arbeitstageVergangen = arbeitstage.filter((tag) => tag < heuteIso).length;
  const arbeitstageVerbleibend = arbeitstageGesamt - arbeitstageVergangen;
  const gestellt = gestelltJeMonat.reduce((sum, wert) => sum + (Number(wert) || 0), 0);
  const sollBisHeute = sollProTag * arbeitstageVergangen;
  const differenz = gestellt - sollBisHeute;
  const nochZuStellen = Math.max(0, zielWert - gestellt);
  const proTagNoetig = arbeitstageVerbleibend > 0 ? nochZuStellen / arbeitstageVerbleibend : null;

  const tageJeMonat = Array(12).fill(0);
  arbeitstage.forEach((iso) => { tageJeMonat[Number(iso.slice(5, 7)) - 1] += 1; });

  let sollKumuliert = 0;
  let istKumuliert = 0;
  const monate = tageJeMonat.map((tage, index) => {
    const soll = sollProTag * tage;
    const ist = Number(gestelltJeMonat[index]) || 0;
    sollKumuliert += soll;
    istKumuliert += ist;
    return {
      monat: index + 1,
      arbeitstage: tage,
      soll: round1(soll),
      ist,
      differenz: round1(ist - soll),
      sollKumuliert: round1(sollKumuliert),
      istKumuliert,
      differenzKumuliert: round1(istKumuliert - sollKumuliert)
    };
  });

  return {
    jahr,
    ziel: zielWert,
    arbeitstageGesamt,
    arbeitstageVergangen,
    arbeitstageVerbleibend,
    sollProTag: Math.round(sollProTag * 100) / 100,
    sollBisHeute: round1(sollBisHeute),
    gestellt,
    differenz: round1(differenz),
    nochZuStellen,
    proTagNoetig: proTagNoetig === null ? null : Math.round(proTagNoetig * 100) / 100,
    monate
  };
};
