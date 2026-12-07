/// <reference path="../pb_data/types.d.ts" />
// Eingeschränkte Nutzer ohne Truppe sahen bisher alle Projekte mit Status
// "Geplant"/"In Bearbeitung" (und Bauzeitenplan-Einträge ohne Truppe):
// PocketBase vergleicht leere Mehrfachwerte als "", so dass
// "schedule_entries_via_project.crew ?= @request.auth.crews.id" auch ohne
// Einträge und ohne Truppe zutrifft. Jeder Truppen-Vergleich bekommt deshalb
// "@request.auth.crews:length > 0" vorangestellt.
const GUARD = "@request.auth.crews:length > 0 && "
const RULE_FIELDS = ["listRule", "viewRule", "createRule", "updateRule", "deleteRule"]
const COMPARISON = /([@\w.:]+ \?= @request\.auth\.crews\.id|@request\.auth\.crews\.id \?= [@\w.:]+)/g

// Regeln sind im JSVM Zeiger-Objekte (*string); als Text auslesen.
const ruleText = (collection, field) => {
  const text = JSON.parse(JSON.stringify(collection[field] ?? null))
  return typeof text === "string" ? text : null
}

const rewrite = (app, transform) => {
  for (const name of ["projects", "schedule_entries"]) {
    const collection = app.findCollectionByNameOrId(name)
    for (const field of RULE_FIELDS) {
      const rule = ruleText(collection, field)
      if (rule !== null) collection[field] = transform(rule)
    }
    app.save(collection)
  }
}

migrate((app) => {
  rewrite(app, (rule) => rule.replace(COMPARISON, (match) => `(${GUARD}${match})`))
}, (app) => {
  rewrite(app, (rule) => rule.replace(/\(@request\.auth\.crews:length > 0 && ([^()]+)\)/g, "$1"))
})
