/// <reference path="../pb_data/types.d.ts" />
// Projektdateien nur noch mit Datei-Token ausliefern. Die Prüfung der
// Sicherheitsstufe übernimmt pb_hooks/project_file_access.pb.js.
migrate((app) => {
  const projects = app.findCollectionByNameOrId("projects")
  projects.fields.getByName("files").protected = true
  app.save(projects)
}, (app) => {
  const projects = app.findCollectionByNameOrId("projects")
  projects.fields.getByName("files").protected = false
  app.save(projects)
})
