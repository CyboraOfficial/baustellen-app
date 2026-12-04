/// <reference path="../pb_data/types.d.ts" />
// Serverseitige Prüfung der Sicherheitsstufen für Projektdateien.
// Gemeinsame Logik: pb_hooks/project_file_security.js

// Download: Datei- und Ordnerstufe dürfen die Stufe des Nutzers nicht übersteigen.
onFileDownloadRequest((e) => {
  if (e.fileField?.name !== "files") {
    e.next()
    return
  }
  const sec = require(`${__hooks}/project_file_security.js`)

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

  const access = sec.userAccess(e.app, auth)
  if (access.isAdmin) {
    e.next()
    return
  }

  // servedPath: "<collection>/<record>/<datei>" oder bei Vorschaubildern
  // "<collection>/<record>/thumbs_<datei>/<größe>_<datei>". Dateinamen selbst
  // enthalten keinen "/", können aber mit "thumbs_" beginnen.
  const record = e.record
  const relativePath = e.servedPath.slice(record.baseFilesPath().length + 1)
  const slash = relativePath.indexOf("/")
  const fileName = slash >= 0 && relativePath.startsWith("thumbs_")
    ? relativePath.slice("thumbs_".length, slash)
    : relativePath

  const required = sec.effectiveLevel(
    sec.parseJsonMap(record.getString("fileSecurityLevels")),
    sec.parseJsonMap(record.getString("fileFolders")),
    fileName,
    sec.folderLevelLookup(e.app)
  )
  if (required > access.level) {
    throw new ForbiddenError("Keine Berechtigung für diese Datei.")
  }
  e.next()
}, "projects")

// Bearbeiten: Dateien über der eigenen Stufe dürfen weder umgestuft, aus
// geschützten Ordnern gelöst noch gelöscht werden; eigene Änderungen dürfen
// keine Datei über die eigene Stufe heben.
onRecordUpdateRequest((e) => {
  if (e.hasSuperuserAuth() || !e.auth) {
    e.next()
    return
  }
  const sec = require(`${__hooks}/project_file_security.js`)
  const access = sec.userAccess(e.app, e.auth)
  if (access.isAdmin) {
    e.next()
    return
  }

  const original = e.record.original()
  const oldFiles = original.getStringSlice("files")
  // Bei Uploads enthält "files" neben Namen auch neue Datei-Objekte;
  // getStringSlice() würde die Liste dann nicht vollständig liefern.
  const rawFiles = e.record.get("files")
  const newFiles = (Array.isArray(rawFiles) ? rawFiles : [rawFiles])
    .map((value) => typeof value === "string" ? value : String(value?.name || ""))
    .filter(Boolean)
  const oldLevels = sec.parseJsonMap(original.getString("fileSecurityLevels"))
  const newLevels = sec.parseJsonMap(e.record.getString("fileSecurityLevels"))
  const oldFolders = sec.parseJsonMap(original.getString("fileFolders"))
  const newFolders = sec.parseJsonMap(e.record.getString("fileFolders"))
  const folderLevel = sec.folderLevelLookup(e.app)

  const changed = (fileName) =>
    sec.levelOf(oldLevels, fileName) !== sec.levelOf(newLevels, fileName) ||
    sec.folderOf(oldFolders, fileName) !== sec.folderOf(newFolders, fileName)

  for (const fileName of oldFiles) {
    if (sec.effectiveLevel(oldLevels, oldFolders, fileName, folderLevel) <= access.level) continue
    if (!newFiles.includes(fileName) || changed(fileName)) {
      throw new ForbiddenError("Keine Berechtigung für diese Datei.")
    }
  }

  for (const fileName of newFiles) {
    if (changed(fileName) &&
        sec.effectiveLevel(newLevels, newFolders, fileName, folderLevel) > access.level) {
      throw new ForbiddenError("Diese Sicherheitsstufe darf nicht vergeben werden.")
    }
  }

  e.next()
}, "projects")
