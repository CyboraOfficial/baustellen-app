/// <reference path="../pb_data/types.d.ts" />
// Schutz des Änderungsprotokolls (projects.log): Der Client darf das
// Protokoll nur ergänzen. Bisherige Einträge kommen immer aus dem gespeicherten
// Datensatz, Nutzer und Uhrzeit neuer Einträge setzt der Server. Damit lassen
// sich Einträge weder löschen noch umschreiben oder auf andere Namen fälschen,
// und gleichzeitige Bearbeitungen überschreiben sich nicht gegenseitig.
// Logik: pb_hooks/project_log_shared.js (Nachbau von src/projectLog.mjs).

// Hinweis: PocketBase führt die Handler isoliert aus; Hilfsfunktionen deshalb
// nur über require() nutzen, nicht als Variablen auf oberster Ebene.

onRecordUpdateRequest((e) => {
  if (e.hasSuperuserAuth() || !e.auth) {
    e.next()
    return
  }
  const shared = require(`${__hooks}/project_log_shared.js`)
  const stored = shared.parseLogField(e.record.original())
  const proposed = shared.parseLogField(e.record)
  if (JSON.stringify(stored) !== JSON.stringify(proposed)) {
    const now = Math.floor(Date.now() / 1000)
    const next = shared.buildServerLog(stored, proposed, e.auth.getString("email"), now)
    e.record.set("log", JSON.stringify(stored) === JSON.stringify(next) ? stored : next)
  }
  e.next()
}, "projects")

onRecordCreateRequest((e) => {
  if (e.hasSuperuserAuth() || !e.auth) {
    e.next()
    return
  }
  // Neue Baustellen starten mit einem leeren Protokoll plus „angelegt“.
  e.record.set("log", [{
    t: Math.floor(Date.now() / 1000),
    u: e.auth.getString("email"),
    c: [["Baustelle angelegt"]]
  }])
  e.next()
}, "projects")
