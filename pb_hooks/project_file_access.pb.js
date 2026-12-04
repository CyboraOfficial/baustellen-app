/// <reference path="../pb_data/types.d.ts" />
// Serverseitige Prüfung der Sicherheitsstufen für Projektdateien.
// Hooks laufen in einer eigenen VM ohne Zugriff auf das Frontend, daher ist
// die Logik aus src/permissions.js (getRoleSecurityLevel,
// getEffectiveSecurityLevel, getFileSecurityLevel) und
// getUserVisibleProjectFiles in src/App.jsx hier nachgebildet.
onFileDownloadRequest((e) => {
  if (e.fileField?.name !== "files") {
    e.next()
    return
  }

  const parseJsonMap = (raw) => {
    try {
      const parsed = JSON.parse(raw || "{}")
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
    } catch (_) {
      return {}
    }
  }

  let auth = null
  const token = e.requestInfo().query["token"]
  if (token) {
    try {
      auth = e.app.findAuthRecordByToken(token, "file")
    } catch (_) {
      auth = null
    }
  }
  if (!auth) auth = e.auth
  if (!auth) throw new ForbiddenError("Für diese Datei ist eine Anmeldung nötig.")
  if (auth.collection().name === "_superusers") {
    e.next()
    return
  }

  const defaults = { admin: 4, buero: 3, bauleiter: 2, monteur: 1 }
  let userLevel = 1
  let isAdmin = false
  const roleIds = auth.getStringSlice("roles")
  if (roleIds.length > 0) {
    for (const role of e.app.findRecordsByIds("role_permissions", roleIds)) {
      const roleName = role.getString("role")
      if (roleName === "admin") isAdmin = true
      const stored = Number(role.get("securityLevel"))
      const level = Number.isFinite(stored) && stored > 0 ? Math.round(stored) : (defaults[roleName] || 1)
      if (level > userLevel) userLevel = level
    }
  }
  if (isAdmin) {
    e.next()
    return
  }

  // servedPath: "<collection>/<record>/<datei>" oder bei Vorschaubildern
  // "<collection>/<record>/thumbs_<datei>/<größe>_<datei>".
  const record = e.record
  const relativePath = e.servedPath.slice(record.baseFilesPath().length + 1)
  const fileName = relativePath.startsWith("thumbs_")
    ? relativePath.slice("thumbs_".length).split("/")[0]
    : relativePath
  let requiredLevel = Math.max(1, Math.round(Number(parseJsonMap(record.getString("fileSecurityLevels"))[fileName]) || 1))

  const folderId = String(parseJsonMap(record.getString("fileFolders"))[fileName] || "")
  if (folderId) {
    let folder = null
    try {
      folder = e.app.findRecordById("file_folders", folderId)
    } catch (_) {
      folder = null
    }
    if (folder) {
      const folderLevel = Number(folder.get("securityLevel")) || 0
      if (folderLevel > requiredLevel) requiredLevel = folderLevel
    }
  }

  if (requiredLevel > userLevel) {
    throw new ForbiddenError("Keine Berechtigung für diese Datei.")
  }
  e.next()
}, "projects")
