/// <reference path="../pb_data/types.d.ts" />
// Gemeinsame Logik für Sicherheitsstufen von Projektdateien.
// Hooks laufen in einer eigenen VM ohne Zugriff auf das Frontend, daher ist
// die Logik aus src/permissions.js (getRoleSecurityLevel,
// getEffectiveSecurityLevel, getFileSecurityLevel) und
// getUserVisibleProjectFiles in src/App.jsx hier nachgebildet.
// Wird per require() aus den *.pb.js-Hooks geladen.

const DEFAULT_ROLE_SECURITY_LEVELS = { admin: 4, buero: 3, bauleiter: 2, monteur: 1 }

const parseJsonMap = (raw) => {
  let parsed = raw
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed || "{}")
    } catch (_) {
      return {}
    }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
}

const levelOf = (levels, fileName) =>
  Math.max(1, Math.round(Number(levels[fileName]) || 1))

const folderOf = (folders, fileName) => String(folders[fileName] || "")

// Höchste Stufe der Rollen des Nutzers; Rolle "admin" darf alles.
const userAccess = (app, auth) => {
  let level = 1
  let isAdmin = false
  const roleIds = auth.getStringSlice("roles")
  if (roleIds.length > 0) {
    for (const role of app.findRecordsByIds("role_permissions", roleIds)) {
      const roleName = role.getString("role")
      if (roleName === "admin") isAdmin = true
      const stored = Number(role.get("securityLevel"))
      const roleLevel = Number.isFinite(stored) && stored > 0
        ? Math.round(stored)
        : (DEFAULT_ROLE_SECURITY_LEVELS[roleName] || 1)
      if (roleLevel > level) level = roleLevel
    }
  }
  return { level, isAdmin }
}

// Liefert eine Funktion folderId -> Stufe (0, wenn Ordner unbekannt).
const folderLevelLookup = (app) => {
  const cache = {}
  return (folderId) => {
    if (!folderId) return 0
    if (!(folderId in cache)) {
      try {
        cache[folderId] = Number(app.findRecordById("file_folders", folderId).get("securityLevel")) || 0
      } catch (_) {
        cache[folderId] = 0
      }
    }
    return cache[folderId]
  }
}

// Effektive Stufe = max(Dateistufe, Stufe des zugeordneten Ordners).
const effectiveLevel = (levels, folders, fileName, folderLevel) =>
  Math.max(levelOf(levels, fileName), folderLevel(folderOf(folders, fileName)))

module.exports = {
  parseJsonMap,
  levelOf,
  folderOf,
  userAccess,
  folderLevelLookup,
  effectiveLevel
}
