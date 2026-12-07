/// <reference path="../pb_data/types.d.ts" />
// projects.updateRule: Eingeschränkte Nutzer (onlyAssignedProjects) dürfen nur
// Projekte bearbeiten, die sie auch sehen (gleiche Bedingung wie listRule).
// Zusätzlich dürfen Bauzeitenplan-Bearbeiter und Rollen mit Leserecht
// Abrechnung den Status setzen; welche Felder jemand ändern darf, prüft
// pb_hooks/project_field_access.pb.js.
const APPROVED = "@request.auth.approved = true"

const rules = () => {
  const rp = "@collection.role_permissions"
  const assigned = `${rp}.id ?= @request.auth.roles.id`
  const isAdmin = `(@request.auth.role = 'admin' || (${assigned} && ${rp}.role = 'admin'))`
  const hasPermission = (permission) => `(${assigned} && ${rp}.${permission} ?= true)`
  const unrestricted = `${isAdmin} || (${assigned} && ${rp}.onlyAssignedProjects ?= false)`
  const visible = `(${unrestricted} || (schedule_entries_via_project.crew ?= @request.auth.crews.id && (statuses ~ 'Geplant' || statuses ~ 'In Bearbeitung')))`
  const editPermissions = (list) => list.map(hasPermission).join(" || ")
  const tabEdits = ["editAllgemein", "editDateien", "editMasten", "editAufmass", "editAbrechnung"]

  return {
    old: `${APPROVED} && (${isAdmin} || ${editPermissions(tabEdits)})`,
    updateRule: `${APPROVED} && (${isAdmin} || (${visible} && (${editPermissions([...tabEdits, "editBauzeitenplan", "tabAbrechnung"])})))`
  }
}

migrate((app) => {
  const projects = app.findCollectionByNameOrId("projects")
  projects.updateRule = rules().updateRule
  app.save(projects)
}, (app) => {
  const projects = app.findCollectionByNameOrId("projects")
  projects.updateRule = rules().old
  app.save(projects)
})
