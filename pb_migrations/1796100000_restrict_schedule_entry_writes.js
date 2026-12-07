/// <reference path="../pb_data/types.d.ts" />
// Eingeschränkte Nutzer (onlyAssignedProjects) dürfen im Bauzeitenplan nur
// Einträge der eigenen Truppen schreiben und nur Projekte einplanen, die sie
// bereits sehen. Bisher wurde das nur im Frontend gefiltert.
const rules = () => {
  const rp = "@collection.role_permissions"
  const assigned = `${rp}.id ?= @request.auth.roles.id`
  const isAdmin = `(@request.auth.role = 'admin' || (${assigned} && ${rp}.role = 'admin'))`
  const hasPermission = (permission) => `(${assigned} && ${rp}.${permission} ?= true)`
  const adminOr = (permission) => `${isAdmin} || ${hasPermission(permission)}`
  const unrestricted = `${isAdmin} || (${assigned} && ${rp}.onlyAssignedProjects ?= false)`

  // Gleiche Sichtbarkeit wie projects.listRule für eingeschränkte Nutzer.
  const vp = "@collection.projects:bzpVisible"
  const projectVisible = `(${vp}.id ?= @request.body.project && ${vp}.schedule_entries_via_project.crew ?= @request.auth.crews.id && (${vp}.statuses ?~ 'Geplant' || ${vp}.statuses ?~ 'In Bearbeitung'))`
  const noProject = "@request.body.project = ''"
  const bodyCrewOwn = "@request.auth.crews.id ?= @request.body.crew"

  const restrictedCreate = `(${bodyCrewOwn} && (${noProject} || ${projectVisible}))`
  const restrictedUpdate = `(crew ?= @request.auth.crews.id`
    + ` && (@request.body.crew:changed = false || ${bodyCrewOwn})`
    + ` && (@request.body.project:changed = false || ${noProject} || ${projectVisible}))`
  const restrictedDelete = "(crew ?= @request.auth.crews.id)"

  const canEdit = `(${adminOr("editBauzeitenplan")})`
  return {
    old: adminOr("editBauzeitenplan"),
    createRule: `${canEdit} && (${unrestricted} || ${restrictedCreate})`,
    updateRule: `${canEdit} && (${unrestricted} || ${restrictedUpdate})`,
    deleteRule: `${canEdit} && (${unrestricted} || ${restrictedDelete})`
  }
}

migrate((app) => {
  const r = rules()
  const entries = app.findCollectionByNameOrId("schedule_entries")
  entries.createRule = r.createRule
  entries.updateRule = r.updateRule
  entries.deleteRule = r.deleteRule
  app.save(entries)
}, (app) => {
  const r = rules()
  const entries = app.findCollectionByNameOrId("schedule_entries")
  entries.createRule = r.old
  entries.updateRule = r.old
  entries.deleteRule = r.old
  app.save(entries)
})
