/// <reference path="../pb_data/types.d.ts" />
// Gesperrte Konten (approved = false) verlieren sofort den Zugriff, nicht
// erst, wenn ihr Token abläuft. Bisher wurde "approved" nur beim Login im
// Hook pb_hooks/user_approval.pb.js geprüft.
//
// Jede Regel, die sich auf @request.auth bezieht, bekommt das Präfix
// "@request.auth.approved = true && (...)". Ausnahmen:
// - users.createRule: Registrierung ohne Login muss weiter möglich sein.
// - Regeln null (nur Superuser) und "" (öffentlich) bleiben unverändert.
const PREFIX = "@request.auth.approved = true && ("
const RULE_FIELDS = ["listRule", "viewRule", "createRule", "updateRule", "deleteRule"]
const SKIP = { users: ["createRule", "authRule", "manageRule"] }

// Regeln sind im JSVM Zeiger-Objekte (*string); als Text auslesen.
const ruleText = (collection, field) => {
  const text = JSON.parse(JSON.stringify(collection[field] ?? null))
  return typeof text === "string" ? text : null
}

const targets = (app) =>
  app.findAllCollections().filter((collection) => !collection.system && collection.type !== "view")

migrate((app) => {
  for (const collection of targets(app)) {
    let changed = false
    for (const field of RULE_FIELDS) {
      if ((SKIP[collection.name] || []).includes(field)) continue
      const rule = ruleText(collection, field)
      if (rule === null || !rule.includes("@request.auth")) continue
      if (rule.startsWith(PREFIX)) continue
      collection[field] = `${PREFIX}${rule})`
      changed = true
    }
    if (changed) app.save(collection)
  }
}, (app) => {
  for (const collection of targets(app)) {
    let changed = false
    for (const field of RULE_FIELDS) {
      const rule = ruleText(collection, field)
      if (rule === null || !rule.startsWith(PREFIX) || !rule.endsWith(")")) continue
      collection[field] = rule.slice(PREFIX.length, -1)
      changed = true
    }
    if (changed) app.save(collection)
  }
})
