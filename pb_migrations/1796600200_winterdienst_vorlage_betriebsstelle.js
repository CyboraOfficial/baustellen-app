/// <reference path="../pb_data/types.d.ts" />
// Winterdienst: dritte Excel-Vorlage für Standorte mit Preis pro Einsatz.
const TYPEN = ["aufmass", "stundenzettel"]

const setTypen = (app, typen) => {
  const vorlagen = app.findCollectionByNameOrId("winterdienst_vorlagen")
  vorlagen.fields.getByName("typ").values = typen
  app.save(vorlagen)
}

migrate((app) => {
  setTypen(app, [...TYPEN, "betriebsstelle"])
}, (app) => {
  for (const record of app.findRecordsByFilter("winterdienst_vorlagen", "typ = 'betriebsstelle'", "", 0, 0)) app.delete(record)
  setTypen(app, TYPEN)
})
