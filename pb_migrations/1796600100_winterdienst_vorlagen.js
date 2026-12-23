/// <reference path="../pb_data/types.d.ts" />
// Winterdienst: Angaben für Aufmaß und Stundenzettel sowie die Excel-Vorlagen dazu.
// Die Vorlagen enthalten Unterschrift, Bestellnummer und Preise. Sie sind deshalb
// geschützt und nur mit dem Recht "editWinterdienst" abrufbar.
const VORLAGEN = "winterdienst_vorlagen"
const NEUE_FELDER = {
  winterdienst_standorte: ["gruppe"],
  winterdienst_einsaetze: ["beginn", "ende", "stundenart"],
  winterdienst_monate: ["nummer"]
}
const ARTEN = ["einsatz", "stationen", "umspannwerk", "gutschrift"]

migrate((app) => {
  const zeit = "^([01]\\d|2[0-3]):[0-5]\\d$"

  const standorte = app.findCollectionByNameOrId("winterdienst_standorte")
  standorte.fields.getByName("art").values = [...ARTEN, "aufmass"]
  standorte.fields.add(new TextField({ "name": "gruppe", "max": 100 }))
  app.save(standorte)

  const einsaetze = app.findCollectionByNameOrId("winterdienst_einsaetze")
  einsaetze.fields.add(
    new TextField({ "name": "beginn", "max": 5, "pattern": zeit }),
    new TextField({ "name": "ende", "max": 5, "pattern": zeit }),
    new SelectField({ "name": "stundenart", "maxSelect": 1, "values": ["normal", "ueber", "nacht", "sonntag", "feiertag"] })
  )
  app.save(einsaetze)

  const monate = app.findCollectionByNameOrId("winterdienst_monate")
  monate.fields.add(new TextField({ "name": "nummer", "max": 40 }))
  app.save(monate)

  const rp = "@collection.role_permissions"
  const assigned = `${rp}.id ?= @request.auth.roles.id`
  const isAdmin = `(@request.auth.role = 'admin' || (${assigned} && ${rp}.role ?= 'admin'))`
  const canEdit = `(${assigned} && ${rp}.winterdienst ?= true && ${rp}.editWinterdienst ?= true)`
  const rule = `@request.auth.approved = true && (${isAdmin} || ${canEdit})`

  const vorlagen = new Collection({
    "name": VORLAGEN,
    "type": "base",
    "listRule": rule,
    "viewRule": rule,
    "createRule": rule,
    "updateRule": rule,
    "deleteRule": rule,
    "indexes": ["CREATE UNIQUE INDEX idx_winterdienst_vorlagen_typ ON winterdienst_vorlagen (`typ`)"]
  })
  vorlagen.fields.add(
    new SelectField({ "name": "typ", "required": true, "maxSelect": 1, "values": ["aufmass", "stundenzettel"] }),
    new FileField({
      "name": "datei",
      "required": true,
      "maxSelect": 1,
      "maxSize": 5242880,
      "protected": true,
      "mimeTypes": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
    })
  )
  app.save(vorlagen)
}, (app) => {
  app.delete(app.findCollectionByNameOrId(VORLAGEN))
  // Standorte mit der neuen Abrechnungsart auf die nächstliegende alte zurücksetzen.
  app.db().newQuery("UPDATE winterdienst_standorte SET art = 'gutschrift' WHERE art = 'aufmass'").execute()
  for (const name of Object.keys(NEUE_FELDER)) {
    const collection = app.findCollectionByNameOrId(name)
    if (name === "winterdienst_standorte") collection.fields.getByName("art").values = ARTEN
    for (const feld of NEUE_FELDER[name]) collection.fields.removeByName(feld)
    app.save(collection)
  }
})
