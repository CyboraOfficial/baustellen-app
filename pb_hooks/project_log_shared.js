/// <reference path="../pb_data/types.d.ts" />
// Server-Nachbau der Protokoll-Logik aus src/projectLog.mjs (normalizeLogEntry,
// mergeChanges, compactLog). Hooks laufen in einer eigenen VM ohne Zugriff auf
// das Frontend. src/projectLog.test.mjs prüft, dass beide gleich rechnen.
// Wird per require() aus project_log_guard.pb.js geladen.

const LOG_MERGE_GAP_SECONDS = 15 * 60
const LOG_MERGE_MAX_SPAN_SECONDS = 60 * 60

// Nur einfache Werte als Text übernehmen; Objekte würden sonst als „[object Object]“ erscheinen.
const logText = (value) => (["string", "number", "boolean"].includes(typeof value) ? String(value) : "")
const isValidChange = (c) => c.length > 0 && c[0] !== "" && c[0] !== "[object Object]"

// Alte Einträge tragen deutsche Ortszeit („10.12.2026, 09:02:13“), unabhängig
// von der Zeitzone des Rechners. Sommerzeit: letzter Sonntag im März bis
// letzter Sonntag im Oktober, jeweils 01:00 UTC.
const lastSundayUtc = (year, month) => {
  const last = new Date(Date.UTC(year, month + 1, 0))
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1)
}
const berlinToEpochSeconds = (y, mo, d, h, mi, s) => {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s)
  const summer = asUtc - 2 * 3600000 >= lastSundayUtc(y, 2) && asUtc - 2 * 3600000 < lastSundayUtc(y, 9)
  return Math.floor((asUtc - (summer ? 2 : 1) * 3600000) / 1000)
}
const parseGermanLogDate = (value) => {
  const match = String(value || "").match(/(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/)
  if (!match) return 0
  const n = match.slice(1).map((v) => Number(v || 0))
  const seconds = berlinToEpochSeconds(n[2], n[1], n[0], n[3], n[4], n[5])
  return Number.isFinite(seconds) ? seconds : 0
}

const normalizeLogEntry = (entry) => {
  if (!entry || typeof entry !== "object") return null
  if (Array.isArray(entry.c)) {
    const result = {
      t: Number(entry.t) || 0,
      u: logText(entry.u) || "Unbekannt",
      c: entry.c.filter(Array.isArray).map((c) => c.slice(0, 3).map(logText)).filter(isValidChange)
    }
    if (entry.tf) result.tf = Number(entry.tf)
    if (entry.m) result.m = Number(entry.m) || 0
    if (Array.isArray(entry.mf)) result.mf = entry.mf.map(logText).filter(Boolean)
    return result
  }
  const changes = []
  if (Array.isArray(entry.changes) && entry.changes.length > 0) {
    entry.changes.forEach((c) => changes.push([logText(c && c.field), logText(c && c.old), logText(c && c.new)]))
  } else if (logText(entry.action)) {
    changes.push([logText(entry.action)])
  }
  return {
    t: parseGermanLogDate(entry.date),
    u: logText(entry.user) || "Unbekannt",
    c: changes.filter(isValidChange)
  }
}

const changeKey = (change) => (change.length === 1 ? `n:${change[0]}` : `f:${change[0]}`)

const mergeChanges = (first, second) => {
  const merged = new Map()
  ;[...(first || []), ...(second || [])].forEach((change) => {
    if (!Array.isArray(change) || change.length === 0) return
    const key = changeKey(change)
    const prev = merged.get(key)
    if (prev && change.length === 3) {
      merged.set(key, [change[0], prev[1], change[2]])
    } else if (!prev) {
      merged.set(key, change)
    }
  })
  return [...merged.values()].filter((c) => c.length !== 3 || String(c[1]) !== String(c[2]))
}

const canMerge = (previous, next) =>
  !!previous && !!next &&
  previous.u === next.u &&
  previous.t > 0 && next.t >= previous.t &&
  next.t - previous.t <= LOG_MERGE_GAP_SECONDS &&
  next.t - (previous.tf || previous.t) <= LOG_MERGE_MAX_SPAN_SECONDS

const mergeEntries = (previous, next) => ({
  t: next.t,
  tf: previous.tf || previous.t,
  u: previous.u,
  c: mergeChanges(previous.c, next.c),
  m: (previous.m || 0) + (next.m || 0),
  mf: [...(previous.mf || []), ...(next.mf || [])]
})

const finalizeEntry = (entry) => {
  const result = { t: entry.t, u: entry.u, c: (entry.c || []).map((c) => (c.length === 3 ? [c[0], c[1], c[2]] : [c[0]])) }
  if (entry.tf && entry.tf !== entry.t) result.tf = entry.tf
  if (entry.m > 0) {
    result.m = entry.m
    const areas = [...new Set(entry.mf || [])]
    if (areas.length) result.mf = areas
  }
  return result
}

const compactLog = (log) => {
  const list = Array.isArray(log) ? log : []
  const result = []
  list.forEach((raw) => {
    const entry = normalizeLogEntry(raw)
    if (!entry) return
    const last = result[result.length - 1]
    if (canMerge(last, entry)) {
      result[result.length - 1] = mergeEntries(last, entry)
    } else {
      result.push(entry)
    }
  })
  return result
    .map(finalizeEntry)
    .filter((e) => e.c.length > 0 || e.m > 0)
}

// Liest das JSON-Feld "log" eines Datensatzes als Array.
const parseLogField = (record) => {
  const text = record.getString("log")
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch (_) {
    return []
  }
}

const stableJson = (value) => JSON.stringify(value === undefined ? null : value)

// Baut das neue Protokoll aus dem gespeicherten Stand des Servers und den
// Angaben des Clients. Alte Einträge kommen ausschließlich vom Server, Nutzer
// und Uhrzeit des neuen Eintrags setzt der Server.
//   stored:   bisher gespeichertes Protokoll
//   proposed: vom Client gesendetes Protokoll
//   user:     E-Mail des angemeldeten Nutzers
//   now:      Sekunden seit 1970 (Serverzeit)
const buildServerLog = (stored, proposed, user, now) => {
  const base = compactLog(stored)
  const sent = Array.isArray(proposed) ? proposed : []
  const storedRaw = Array.isArray(stored) ? stored : []
  const known = new Set([...storedRaw, ...base].map(stableJson))

  // Neue App-Version: nur der letzte Eintrag ist neu bzw. die Fortsetzung des
  // eigenen letzten Eintrags. Ältere App-Versionen hängen Einträge im alten
  // Format an; davon zählen nur die, die noch nicht gespeichert sind.
  const last = sent[sent.length - 1]
  const candidates = last && Array.isArray(last.c)
    ? (known.has(stableJson(last)) ? [] : [last])
    : sent.filter((entry) => entry && !Array.isArray(entry.c) && !known.has(stableJson(entry))).slice(-20)

  let result = base
  candidates.forEach((raw) => {
    const entry = normalizeLogEntry(raw)
    if (!entry || entry.c.length === 0) return
    const next = { t: now, u: user, c: entry.c }
    const previous = result[result.length - 1]
    const continuesOwnEntry = Array.isArray(raw.c) && canMerge(previous, next) &&
      Number(raw.tf || raw.t) === (previous.tf || previous.t)
    if (continuesOwnEntry) {
      // Der Client hat seinen eigenen letzten Eintrag fortgeschrieben (inkl.
      // zurückgenommener Änderungen): diesen ersetzen, Beginn bleibt erhalten.
      result = [...result.slice(0, -1), finalizeEntry({ t: now, tf: previous.tf || previous.t, u: user, c: entry.c })]
        .filter((e) => e.c.length > 0 || e.m > 0)
    } else {
      result = compactLog([...result, next])
    }
  })
  return result
}

module.exports = {
  LOG_MERGE_GAP_SECONDS,
  LOG_MERGE_MAX_SPAN_SECONDS,
  parseGermanLogDate,
  normalizeLogEntry,
  mergeChanges,
  compactLog,
  buildServerLog,
  parseLogField
}
