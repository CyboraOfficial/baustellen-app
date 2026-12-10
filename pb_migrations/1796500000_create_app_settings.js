/// <reference path="../pb_data/types.d.ts" />
// Firmenweite Einstellungen (z.B. Masten-Ziel je Jahr, Issue #124).
// Lesen: freigegebene Nutzer mit Adminrolle oder Recht "nachkalkulation".
// Schreiben/Löschen: nur Admins.
const rules = () => {
  const rp = "@collection.role_permissions"
  const assigned = `${rp}.id ?= @request.auth.roles.id`
  const isAdmin = `(@request.auth.role = 'admin' || (${assigned} && ${rp}.role = 'admin'))`
  const canNachkalkulation = `(${assigned} && ${rp}.nachkalkulation ?= true)`
  const approved = "@request.auth.approved = true"
  return {
    read: `${approved} && (${isAdmin} || ${canNachkalkulation})`,
    write: `${approved} && ${isAdmin}`
  }
}

migrate((app) => {
  const collection = new Collection({
    "indexes": [
      "CREATE UNIQUE INDEX idx_app_settings_key ON app_settings (`key`)"
    ],
    "name": "app_settings",
    "type": "base"
  })
  collection.fields.add(
    new TextField({
      "name": "key",
      "required": true,
      "max": 64,
      "pattern": "^[A-Za-z0-9_-]+$"
    }),
    new JSONField({
      "name": "data",
      "maxSize": 20000
    })
  )
  app.save(collection)

  const { read, write } = rules()
  collection.listRule = read
  collection.viewRule = read
  collection.createRule = write
  collection.updateRule = write
  collection.deleteRule = write
  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("app_settings")
  return app.delete(collection)
})
