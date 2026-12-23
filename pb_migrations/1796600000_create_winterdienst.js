/// <reference path="../pb_data/types.d.ts" />
// Winterdienst: Standorte (mit Preisen), Einsätze und Monatsstatus.
// Lesen: Recht "winterdienst". Schreiben: zusätzlich "editWinterdienst".
// Standorte löschen dürfen nur Admins, weil daran alle Einsätze hängen.
// Preise und Firmennamen stehen bewusst nicht hier (öffentliches Repository),
// sie werden in der App importiert.
const PERMISSIONS = ["winterdienst", "editWinterdienst"]
const COLLECTIONS = ["winterdienst_monate", "winterdienst_einsaetze", "winterdienst_standorte"]

const rules = () => {
  const rp = "@collection.role_permissions"
  const assigned = `${rp}.id ?= @request.auth.roles.id`
  // "?=" ist nötig: "=" müsste auf alle Rollen zutreffen und wäre nie erfüllt.
  const isAdmin = `(@request.auth.role = 'admin' || (${assigned} && ${rp}.role ?= 'admin'))`
  const canView = `(${assigned} && ${rp}.winterdienst ?= true)`
  const canEdit = `(${assigned} && ${rp}.winterdienst ?= true && ${rp}.editWinterdienst ?= true)`
  const approved = "@request.auth.approved = true"
  return {
    read: `${approved} && (${isAdmin} || ${canView})`,
    write: `${approved} && (${isAdmin} || ${canEdit})`,
    admin: `${approved} && ${isAdmin}`
  }
}

migrate((app) => {
  const roles = app.findCollectionByNameOrId("role_permissions")
  for (const name of PERMISSIONS) {
    if (!roles.fields.getByName(name)) roles.fields.add(new BoolField({ "name": name }))
  }
  app.save(roles)

  const { read, write, admin } = rules()
  const applyRules = (collection, deleteRule) => {
    collection.listRule = read
    collection.viewRule = read
    collection.createRule = write
    collection.updateRule = write
    collection.deleteRule = deleteRule
    app.save(collection)
  }

  const standorte = new Collection({
    "name": "winterdienst_standorte",
    "type": "base",
    "indexes": ["CREATE UNIQUE INDEX idx_winterdienst_standorte_nr ON winterdienst_standorte (`nr`)"]
  })
  standorte.fields.add(
    new TextField({ "name": "nr", "required": true, "max": 10 }),
    new TextField({ "name": "name", "required": true, "max": 200 }),
    new TextField({ "name": "ausgefuehrtVon", "max": 200 }),
    new TextField({ "name": "abrechnungsweg", "max": 300 }),
    new TextField({ "name": "nachweis", "max": 2000 }),
    new SelectField({
      "name": "art",
      "required": true,
      "maxSelect": 1,
      "values": ["einsatz", "stationen", "umspannwerk", "gutschrift"]
    }),
    new JSONField({ "name": "objekte", "maxSize": 20000 }),
    new JSONField({ "name": "konditionen", "maxSize": 20000 }),
    new BoolField({ "name": "inaktiv" })
  )
  applyRules(standorte, admin)

  const standortRelation = () => new RelationField({
    "name": "standort",
    "required": true,
    "collectionId": standorte.id,
    "cascadeDelete": true,
    "maxSelect": 1
  })

  const einsaetze = new Collection({
    "name": "winterdienst_einsaetze",
    "type": "base",
    "indexes": ["CREATE INDEX idx_winterdienst_einsaetze_datum ON winterdienst_einsaetze (`datum`, `standort`)"]
  })
  einsaetze.fields.add(
    standortRelation(),
    new TextField({ "name": "datum", "required": true, "max": 10, "pattern": "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$" }),
    new SelectField({
      "name": "leistung",
      "required": true,
      "maxSelect": 1,
      "values": ["raeumen_streuen", "streuen", "raeumen", "aussenbereich", "komplett"]
    }),
    new TextField({ "name": "objekt", "max": 200 }),
    new NumberField({ "name": "anzahl", "min": 0, "max": 1000 }),
    new NumberField({ "name": "stunden", "min": 0, "max": 1000 }),
    new NumberField({ "name": "baggerStunden", "min": 0, "max": 1000 }),
    new NumberField({ "name": "salz", "min": 0, "max": 10000 }),
    new TextField({ "name": "bemerkung", "max": 1000 })
  )
  applyRules(einsaetze, write)

  const monate = new Collection({
    "name": "winterdienst_monate",
    "type": "base",
    "indexes": ["CREATE UNIQUE INDEX idx_winterdienst_monate_key ON winterdienst_monate (`standort`, `monat`)"]
  })
  monate.fields.add(
    standortRelation(),
    new TextField({ "name": "monat", "required": true, "max": 7, "pattern": "^\\d{4}-(0[1-9]|1[0-2])$" }),
    new SelectField({
      "name": "status",
      "required": true,
      "maxSelect": 1,
      "values": ["offen", "aufmass", "nachweis", "rechnung", "erledigt", "kein_einsatz"]
    }),
    new TextField({ "name": "bemerkung", "max": 2000 })
  )
  applyRules(monate, write)
}, (app) => {
  for (const name of COLLECTIONS) app.delete(app.findCollectionByNameOrId(name))
  const roles = app.findCollectionByNameOrId("role_permissions")
  for (const name of PERMISSIONS) roles.fields.removeByName(name)
  app.save(roles)
})
