// Änderungsprotokoll einer Baustelle.
//
// Gespeichertes Format (kurze Schlüssel; Werte werden vollständig gespeichert):
//   { t: <Sekunden seit 1970, letzte Änderung>,
//     tf?: <Sekunden, erste Änderung, nur wenn abweichend>,
//     u: <Nutzer>,
//     c: [[feld, alt, neu] | [hinweis]],
//     m?, mf?: nur in älteren Einträgen, die noch gekürzt gespeichert wurden }
// Alte Einträge ({ date, user, action, changes }) werden beim Lesen umgewandelt.

export const LOG_MERGE_GAP_SECONDS = 15 * 60;
export const LOG_MERGE_MAX_SPAN_SECONDS = 60 * 60;

export const PROJECT_FIELD_LABELS = {
  name: "Name",
  address: "Adresse",
  westnetz: "Westnetz",
  type: "Typ",
  statuses: "Status",
  pgk: "PGK",
  notes: "Notizen",
  ab_hsw: "AB HSW",
  ab_mueller: "AB Müller"
};

export const MAST_FIELD_LABELS = {
  aktion: "Aktion",
  mastTypAlt: "Alter Masttyp",
  mastTypNeu: "Neuer Masttyp",
  mastTyp: "Masttyp",
  lphAlt: "LPH alt",
  lphNeu: "LPH neu",
  lph: "LPH",
  typ: "Typ",
  form: "Form",
  leuchten: "Leuchten",
  fotos: "Fotos",
  plaene: "Pläne",
  lichtpunkthoehe: "Lichtpunkthöhe",
  lichtpunkthoeheNeu: "Lichtpunkthöhe neu",
  montageTyp: "Montage-Typ",
  demontageTyp: "Demontage-Typ",
  tauschDemoTyp: "Tausch Demontage-Typ",
  tauschMontageTyp: "Tausch Montage-Typ",
  oberflaeche: "Oberfläche",
  oberflaecheX: "Oberfläche X",
  oberflaecheY: "Oberfläche Y",
  oberflaechenExtra: "Weitere Oberflächen",
  aufmassKabel: "Kabel",
  aufmassKabelErw: "Kabel ERW",
  aufmassMuffen: "Muffen",
  sondersacheRasenkante: "Rasenkanten",
  sondersacheBordstein: "Bordsteine",
  sondersacheRinnenfluss: "Rinnenfluss",
  sondersacheRinnenflussX: "Rinnenfluss X",
  sondersacheRinnenflussY: "Rinnenfluss Y",
  sondersacheMuellerRasenkante: "Müller Rasenkanten",
  sondersacheMuellerBordstein: "Müller Bordsteine",
  sondersacheMuellerRinnenfluss: "Müller Rinnenfluss",
  sondersacheMuellerRinnenflussX: "Müller Rinnenfluss X",
  sondersacheMuellerRinnenflussY: "Müller Rinnenfluss Y",
  lkMontieren: "LK montieren",
  lkDemontieren: "LK demontieren",
  lkTauschen: "LK tauschen",
  sikaMontieren: "SiKa montieren",
  sikaDemontieren: "SiKa demontieren",
  sikaTauschen: "SiKa tauschen",
  auslegerMontieren: "Ausleger montieren",
  auslegerDemontieren: "Ausleger demontieren",
  auslegerTauschen: "Ausleger tauschen",
  steckdosenanschlussMontieren: "Steckdosenanschluss montieren",
  steckdosenanschlussDemontieren: "Steckdosenanschluss demontieren",
  netzanschlussBis1m: "Anschluss bis 1 m",
  netzanschlussUeber1m: "Netzanschluss > 1 m",
  muffenMontierenBis1m: "Muffen mont. bis 1 m",
  muffenMontierenUeber1m: "Muffen mont.",
  muffenMontierenErw: "Muffen mont. ERW",
  grabenTiefeBreite: "Graben",
  grabenKabelverlegen: "Kabel verlegen Mast",
  grabenKabelverlegenErw: "Kabel verlegen Graben",
  grabenOberflaechenAns: "Graben-Oberflächen",
  oberflaecheGraben: "Graben-Oberfläche",
  montagegrube: "Montagegrube",
  montagegrubeOberflaechenAns: "Montagegrube-Oberflächen",
  bodenraketeAns: "Bodenrakete",
  endmuffenAns: "Endmuffen",
  muffenDemoMontage: "Muffen demont.",
  netzanschlussDemoAnzahl: "Netzanschluss demontieren",
  kabelanschlussAbr: "Kabelanschluss (Abriss)",
  muffenMontierenDemo: "Muffen montieren (Abriss)",
  muffenDemo: "Muffen demontieren (Abriss)",
  endmuffenDemo: "Endmuffen (Abriss)",
  grabenTiefeBreiteDemo: "Graben (Abriss)",
  grabenKabelverlegenDemo: "Kabel verlegen (Abriss)",
  grabenOberflaechenAbr: "Graben-Oberflächen (Abriss)",
  oberflaecheGrabenDemo: "Graben-Oberfläche (Abriss)",
  montagegrubeDemo: "Montagegrube (Abriss)",
  montagegrubeOberflaechenAbr: "Montagegrube-Oberflächen (Abriss)",
  bodenraketeAbr: "Bodenrakete (Abriss)",
  kabelAnAbklemmenAnzahl: "Kabel an-/abklemmen",
  kabelanschlussAend: "Kabelanschluss (Tausch)",
  muffenMontierenTausch: "Muffen montieren (Tausch)",
  muffenDemoTausch: "Muffen demontieren (Tausch)",
  grabenTiefeBreiteTausch: "Graben (Tausch)",
  grabenKabelverlegenTausch: "Kabel verlegen (Tausch)",
  grabenOberflaechenAend: "Graben-Oberflächen (Tausch)",
  oberflaecheGrabenTausch: "Graben-Oberfläche (Tausch)",
  montagegrubeTausch: "Montagegrube (Tausch)",
  montagegrubeOberflaechenAend: "Montagegrube-Oberflächen (Tausch)",
  bodenraketeAend: "Bodenrakete (Tausch)",
  endmuffenTausch: "Endmuffen (Tausch)",
  handarbeitStd: "Handarbeit (Std.)",
  aufmassNotiz: "Notiz"
};

export const AUFMASS_ALLGEMEIN_LABELS = {
  transport: "Transport",
  extraInfos: "Extra-Infos",
  tatsaechlicheWerktage: "Tatsächliche Werktage",
  einmessungWeggeschicktAm: "Einmessung weggeschickt am",
  materialbuchungErfolgtAm: "Materialbuchung erfolgt am",
  proformaRechnungWeggeschicktAm: "Proforma-Rechnung weggeschickt am"
};

export const NACHKALKULATION_LABELS = {
  stunden: "Stunden",
  gesamtHsw: "Gesamt HSW",
  gesamtMueller: "Gesamt Müller",
  subKosten: "Sub-Kosten"
};

// Interne Hilfsfelder, die kein Nutzer bewusst ändert.
const IGNORED_MAST_KEYS = new Set(["id", "_id", "_key", "sortKey", "position", "lat", "lng"]);

const humanizeKey = (key) => {
  const spaced = String(key)
    .replace(/_/g, " ")
    .replace(/([a-zäöü0-9])([A-ZÄÖÜ])/g, "$1 $2")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const labelFor = (labels, key) => labels[key] || humanizeKey(key);


const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const isEmptyValue = (v) =>
  v === undefined || v === null || v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (isPlainObject(v) && Object.values(v).every(isEmptyValue));

const stableStringify = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort()
      .filter((k) => !isEmptyValue(value[k]))
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? "");
};

const sameValue = (a, b) => {
  if (isEmptyValue(a) && isEmptyValue(b)) return true;
  if (!isPlainObject(a) && !Array.isArray(a) && !isPlainObject(b) && !Array.isArray(b)) {
    return String(a ?? "") === String(b ?? "");
  }
  return stableStringify(a) === stableStringify(b);
};

const describeLeuchten = (list) => (Array.isArray(list) ? list : [])
  .map((l) => {
    if (!isPlainObject(l)) return String(l ?? "");
    const anzahl = Number(l.anzahl) > 1 ? `${l.anzahl}× ` : "";
    return `${anzahl}${l.typ || "Leuchte"}`;
  })
  .filter(Boolean)
  .join(", ");

// Liefert [feld, alt, neu] für ein geändertes Feld eines Mastes.
const describeMastFieldChange = (fieldLabel, key, oldValue, newValue) => {
  if (key === "leuchten") {
    return [fieldLabel, describeLeuchten(oldValue), describeLeuchten(newValue) || "keine"];
  }
  if (Array.isArray(oldValue) || Array.isArray(newValue)) {
    const oldArr = Array.isArray(oldValue) ? oldValue : [];
    const newArr = Array.isArray(newValue) ? newValue : [];
    const primitive = [...oldArr, ...newArr].every((v) => !isPlainObject(v) && !Array.isArray(v));
    if (primitive) return [fieldLabel, oldArr.join(", "), newArr.join(", ")];
    if (oldArr.length !== newArr.length) return [fieldLabel, String(oldArr.length), String(newArr.length)];
    return [`${fieldLabel} geändert`];
  }
  if (isPlainObject(oldValue) || isPlainObject(newValue)) return [`${fieldLabel} geändert`];
  return [fieldLabel, String(oldValue ?? ""), String(newValue ?? "")];
};

const mastName = (mast, index) => {
  const label = String(mast?.mastLabel || "").trim();
  if (!label) return `Mast ${index + 1}`;
  return /^mast\b/i.test(label) ? label : `Mast ${label}`;
};

const listNames = (names) => {
  if (names.length <= 4) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} und ${names.length - 3} weitere`;
};

// Vergleicht zwei Mastlisten. Masten werden über ihre Bezeichnung zugeordnet,
// ohne Bezeichnung über ihre Position.
export const diffMasten = (oldList, newList) => {
  const oldMasten = Array.isArray(oldList) ? oldList : [];
  const newMasten = Array.isArray(newList) ? newList : [];
  const keyOf = (m, i) => (String(m?.mastLabel || "").trim() ? `l:${String(m.mastLabel).trim()}` : `i:${i}`);

  const oldMap = new Map();
  oldMasten.forEach((m, i) => { if (!oldMap.has(keyOf(m, i))) oldMap.set(keyOf(m, i), { m, i }); });
  const seen = new Set();
  const added = [];
  const changes = [];

  newMasten.forEach((m, i) => {
    const key = keyOf(m, i);
    const name = mastName(m, i);
    seen.add(key);
    const before = oldMap.get(key);
    if (!before) {
      added.push(name);
      return;
    }
    const keys = new Set([...Object.keys(before.m || {}), ...Object.keys(m || {})]);
    keys.forEach((field) => {
      if (field === "mastLabel" || IGNORED_MAST_KEYS.has(field)) return;
      if (sameValue(before.m?.[field], m?.[field])) return;
      const label = `${name} · ${labelFor(MAST_FIELD_LABELS, field)}`;
      changes.push(describeMastFieldChange(label, field, before.m?.[field], m?.[field]));
    });
  });

  const removed = [];
  oldMap.forEach(({ m, i }, key) => { if (!seen.has(key)) removed.push(mastName(m, i)); });

  const result = [];
  if (added.length) result.push([added.length === 1 ? `${added[0]} hinzugefügt` : `${added.length} Masten hinzugefügt: ${added.join(", ")}`]);
  if (removed.length) result.push([removed.length === 1 ? `${removed[0]} entfernt` : `${removed.length} Masten entfernt: ${removed.join(", ")}`]);
  return [...result, ...changes];
};

export const diffProjectFields = (oldValues, newValues) => Object.keys(PROJECT_FIELD_LABELS)
  .filter((key) => key in (newValues || {}))
  .filter((key) => !sameValue(oldValues?.[key], newValues?.[key]))
  .map((key) => [PROJECT_FIELD_LABELS[key], String(oldValues?.[key] ?? ""), String(newValues?.[key] ?? "")]);

export const diffAufmass = (oldAufmass, newAufmass) => {
  const oldAllg = oldAufmass?.allgemein || {};
  const newAllg = newAufmass?.allgemein || {};
  const changes = [];

  Object.keys(AUFMASS_ALLGEMEIN_LABELS).forEach((key) => {
    if (!sameValue(oldAllg[key], newAllg[key])) {
      changes.push([`Aufmaß · ${AUFMASS_ALLGEMEIN_LABELS[key]}`, String(oldAllg[key] ?? ""), String(newAllg[key] ?? "")]);
    }
  });
  const oldNk = oldAllg.nachkalkulation || {};
  const newNk = newAllg.nachkalkulation || {};
  Object.keys(NACHKALKULATION_LABELS).forEach((key) => {
    if (!sameValue(oldNk[key], newNk[key])) {
      changes.push([`Nachkalkulation · ${NACHKALKULATION_LABELS[key]}`, String(oldNk[key] ?? ""), String(newNk[key] ?? "")]);
    }
  });

  const oldMasten = Array.isArray(oldAufmass?.masten) ? oldAufmass.masten : [];
  const newMasten = Array.isArray(newAufmass?.masten) ? newAufmass.masten : [];
  if (oldMasten.length === 0 && newMasten.length > 0) {
    changes.push([`Aufmaß für ${newMasten.length} ${newMasten.length === 1 ? "Mast" : "Masten"} angelegt: ${newMasten.map(mastName).join(", ")}`]);
  } else {
    diffMasten(oldMasten, newMasten).forEach((change) => {
      if (change.length === 1) change = [`Aufmaß: ${change[0]}`];
      changes.push(change);
    });
  }
  return changes;
};

const changeKey = (change) => (change.length === 1 ? `n:${change[0]}` : `f:${change[0]}`);

// Führt Änderungen zusammen: gleiches Feld → ursprünglicher alter Wert, neuester neuer Wert.
// Wird ein Feld auf seinen Ausgangswert zurückgesetzt, entfällt die Zeile.
export const mergeChanges = (first, second) => {
  const merged = new Map();
  [...(first || []), ...(second || [])].forEach((change) => {
    if (!Array.isArray(change) || change.length === 0) return;
    const key = changeKey(change);
    const prev = merged.get(key);
    if (prev && change.length === 3) {
      merged.set(key, [change[0], prev[1], change[2]]);
    } else if (!prev) {
      merged.set(key, change);
    }
  });
  return [...merged.values()].filter((c) => c.length !== 3 || String(c[1]) !== String(c[2]));
};

// Alle Änderungen bleiben vollständig erhalten (keine Kürzung, keine Zeilengrenze).
const finalizeEntry = (entry) => {
  const result = { t: entry.t, u: entry.u, c: (entry.c || []).map((c) => (c.length === 3 ? [c[0], c[1], c[2]] : [c[0]])) };
  if (entry.tf && entry.tf !== entry.t) result.tf = entry.tf;
  if (entry.m > 0) {
    result.m = entry.m;
    const areas = [...new Set(entry.mf || [])];
    if (areas.length) result.mf = areas;
  }
  return result;
};

export const createLogEntry = ({ user, time = new Date(), changes }) => {
  const list = mergeChanges([], changes);
  if (list.length === 0) return null;
  return finalizeEntry({ t: Math.floor(time.getTime() / 1000), u: user || "Unbekannt", c: list });
};

// Alte Einträge tragen deutsche Ortszeit („10.12.2026, 09:02:13“), unabhängig
// von der Zeitzone des Rechners (der Server rechnet in UTC). Sommerzeit: letzter
// Sonntag im März bis letzter Sonntag im Oktober, jeweils 01:00 UTC.
// Gleiche Rechnung wie pb_hooks/project_log_shared.js.
const lastSundayUtc = (year, month) => {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1);
};
const berlinToEpochSeconds = (y, mo, d, h, mi, s) => {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const summer = asUtc - 2 * 3600000 >= lastSundayUtc(y, 2) && asUtc - 2 * 3600000 < lastSundayUtc(y, 9);
  return Math.floor((asUtc - (summer ? 2 : 1) * 3600000) / 1000);
};

// Deutsches Datum (alte Einträge) → Sekunden.
export const parseGermanLogDate = (value) => {
  const match = String(value || "").match(/(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return 0;
  const n = match.slice(1).map((v) => Number(v || 0));
  const seconds = berlinToEpochSeconds(n[2], n[1], n[0], n[3], n[4], n[5]);
  return Number.isFinite(seconds) ? seconds : 0;
};

// Nur einfache Werte als Text übernehmen; Objekte würden sonst als „[object Object]“ erscheinen.
const logText = (value) => (["string", "number", "boolean"].includes(typeof value) ? String(value) : "");
const isValidChange = (c) => c.length > 0 && c[0] !== "" && c[0] !== "[object Object]";

// Wandelt einen Eintrag (alt oder neu) in das kompakte Format um.
export const normalizeLogEntry = (entry) => {
  if (!entry || typeof entry !== "object") return null;
  if (Array.isArray(entry.c)) {
    return {
      t: Number(entry.t) || 0,
      ...(entry.tf ? { tf: Number(entry.tf) } : {}),
      u: logText(entry.u) || "Unbekannt",
      c: entry.c.filter(Array.isArray).map((c) => c.slice(0, 3).map(logText)).filter(isValidChange),
      ...(entry.m ? { m: Number(entry.m) || 0 } : {}),
      ...(Array.isArray(entry.mf) ? { mf: entry.mf.map(logText).filter(Boolean) } : {})
    };
  }
  const changes = [];
  if (Array.isArray(entry.changes) && entry.changes.length > 0) {
    entry.changes.forEach((c) => changes.push([logText(c?.field), logText(c?.old), logText(c?.new)]));
  } else if (logText(entry.action)) {
    changes.push([logText(entry.action)]);
  }
  return {
    t: parseGermanLogDate(entry.date),
    u: logText(entry.user) || "Unbekannt",
    c: changes.filter(isValidChange)
  };
};

const canMerge = (previous, next) =>
  previous && next &&
  previous.u === next.u &&
  previous.t > 0 && next.t >= previous.t &&
  next.t - previous.t <= LOG_MERGE_GAP_SECONDS &&
  next.t - (previous.tf || previous.t) <= LOG_MERGE_MAX_SPAN_SECONDS;

const mergeEntries = (previous, next) => ({
  t: next.t,
  tf: previous.tf || previous.t,
  u: previous.u,
  c: mergeChanges(previous.c, next.c),
  m: (previous.m || 0) + (next.m || 0),
  mf: [...(previous.mf || []), ...(next.mf || [])]
});

// Bringt ein ganzes Protokoll in die kompakte Form. Es wird kein Vorgang gelöscht:
// zeitnahe Einträge desselben Nutzers werden nur zusammengefasst.
export const compactLog = (log) => {
  const list = Array.isArray(log) ? log : [];
  const result = [];
  list.forEach((raw) => {
    const entry = normalizeLogEntry(raw);
    if (!entry) return;
    const last = result[result.length - 1];
    if (canMerge(last, entry)) {
      result[result.length - 1] = mergeEntries(last, entry);
    } else {
      result.push(entry);
    }
  });
  return result
    .map(finalizeEntry)
    .filter((e) => e.c.length > 0 || e.m > 0);
};

// Neuen Eintrag anhängen bzw. mit dem letzten zusammenführen.
export const appendLogEntry = (log, entry) => {
  if (!entry) return compactLog(log);
  return compactLog([...(Array.isArray(log) ? log : []), entry]);
};

const AREA_ORDER = ["Allgemein", "Masten", "Aufmaß", "Nachkalkulation", "Sonstiges"];

const areaOfChange = (change) => {
  const text = String(change[0] || "");
  if (Object.values(PROJECT_FIELD_LABELS).some((l) => text === l || text === `${l} geändert`)) return "Allgemein";
  if (text.startsWith("Nachkalkulation")) return "Nachkalkulation";
  if (text.startsWith("Aufmaß")) return "Aufmaß";
  if (/^(\d+ )?Mast/.test(text) || text.startsWith("Leuchten")) return "Masten";
  return "Sonstiges";
};

// Kurze Zusammenfassung für die Kopfzeile, z. B. „Status, Notizen · Mast 3, Mast 4 · Aufmaß“.
export const summarizeLogEntry = (entry) => {
  const groups = new Map();
  (entry?.c || []).forEach((change) => {
    const area = areaOfChange(change);
    if (!groups.has(area)) groups.set(area, new Set());
    let detail;
    if (area === "Allgemein") detail = String(change[0]).replace(/ geändert$/, "");
    else if (area === "Masten" || area === "Aufmaß") {
      const text = String(change[0]);
      const mast = text.match(/(?:^|: )(Mast [^·:]+?)(?=\s*(?:·|hinzugefügt|entfernt|$))/);
      const allgemein = text.match(/^Aufmaß · (.+)$/);
      detail = mast ? mast[1].trim() : allgemein ? allgemein[1] : null;
    }
    else if (area === "Nachkalkulation") detail = null;
    else detail = String(change[0]);
    if (detail) groups.get(area).add(detail);
  });
  const parts = AREA_ORDER.filter((a) => groups.has(a)).map((area) => {
    const details = [...groups.get(area)];
    if (area === "Allgemein" || area === "Sonstiges") return listNames(details);
    if (details.length === 0) return area;
    return `${area}: ${listNames(details)}`;
  });
  if (entry?.m) parts.push(`+${entry.m} weitere`);
  return parts.join(" · ") || "Änderung";
};

const pad = (n) => String(n).padStart(2, "0");

export const formatLogTime = (entry) => {
  if (!entry?.t) return "Datum unbekannt";
  const end = new Date(entry.t * 1000);
  const fmtDate = (d) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
  const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (!entry.tf || entry.tf === entry.t) return `${fmtDate(end)} ${fmtTime(end)}`;
  const start = new Date(entry.tf * 1000);
  if (fmtDate(start) === fmtDate(end)) {
    return fmtTime(start) === fmtTime(end)
      ? `${fmtDate(end)} ${fmtTime(end)}`
      : `${fmtDate(end)} ${fmtTime(start)}–${fmtTime(end)}`;
  }
  return `${fmtDate(start)} ${fmtTime(start)} – ${fmtDate(end)} ${fmtTime(end)}`;
};

// Eine Änderungszeile als Text, z. B. „Mast 3 · Aktion: Montage → Tausch“.
export const formatLogChange = (change, arrow = "→") => {
  if (!Array.isArray(change) || change.length < 3) return String(change?.[0] ?? "");
  const [field, oldValue, newValue] = change;
  return `${field}: ${oldValue === "" ? "–" : oldValue} ${arrow} ${newValue === "" ? "–" : newValue}`;
};

export const formatLogMore = (entry) => {
  if (!entry?.m) return "";
  const areas = entry.mf?.length ? ` (${entry.mf.join(", ")})` : "";
  return `+ ${entry.m} weitere ${entry.m === 1 ? "Änderung" : "Änderungen"}${areas}`;
};
