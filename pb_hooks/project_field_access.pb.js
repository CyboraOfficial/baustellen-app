/// <reference path="../pb_data/types.d.ts" />
// Bearbeitungsrechte pro Reiter serverseitig durchsetzen. Die API-Regel
// (projects.updateRule) lässt jeden mit irgendeinem Bearbeitungsrecht durch;
// hier wird geprüft, ob jedes tatsächlich GEÄNDERTE Feld zu einem Reiter
// gehört, den der Nutzer bearbeiten darf. Der Autosave in src/App.jsx schickt
// immer viele Felder mit, deshalb zählt nur der geänderte Wert.
// Gemeinsame Logik: pb_hooks/project_file_security.js

onRecordUpdateRequest((e) => {
  if (e.hasSuperuserAuth() || !e.auth) {
    e.next()
    return
  }
  const sec = require(`${__hooks}/project_file_security.js`)
  const perms = sec.userPermissions(e.app, e.auth)
  if (perms.isAdmin) {
    e.next()
    return
  }

  // Wie canEditTab() in src/App.jsx: Lese- und Bearbeitungsrecht nötig.
  const tab = (view, edit) => perms.has(view) && perms.has(edit)
  const editAllgemein = tab("tabAllgemein", "editAllgemein")
  const editDateien = tab("tabDateien", "editDateien")
  const editMasten = tab("tabMasten", "editMasten")
  const editAufmass = tab("tabAufmass", "editAufmass")
  const editAbrechnung = tab("tabAbrechnung", "editAbrechnung")
  const anyTabEdit = editAllgemein || editDateien || editMasten || editAufmass || editAbrechnung
  // Status setzen auch der Bauzeitenplan ("Geplant") und die Hinweise im
  // Glockensymbol (Proforma/Abrechnung, sichtbar mit Leserecht Abrechnung).
  const editStatus = editAllgemein || perms.has("editBauzeitenplan") || perms.has("tabAbrechnung")

  const sortKeys = (value) => {
    if (Array.isArray(value)) return value.map(sortKeys)
    if (value && typeof value === "object") {
      const sorted = {}
      for (const key of Object.keys(value).sort()) sorted[key] = sortKeys(value[key])
      return sorted
    }
    return value
  }
  const stable = (value) => JSON.stringify(sortKeys(value === undefined ? null : value))
  const parseJson = (raw) => {
    if (!raw) return null
    try {
      return JSON.parse(raw)
    } catch (_) {
      return raw
    }
  }
  const fileNames = (record) => {
    // Bei Uploads enthält "files" neben Namen auch neue Datei-Objekte.
    const raw = record.get("files")
    return (Array.isArray(raw) ? raw : [raw])
      .map((value) => typeof value === "string" ? value : String(value?.name || ""))
      .filter(Boolean)
  }

  const collection = e.record.collection()
  const valueOf = (record, name) => {
    const type = collection.fields.getByName(name)?.type()
    if (type === "json") return stable(parseJson(record.getString(name)))
    if (type === "file") return stable(fileNames(record))
    return stable(record.getString(name))
  }

  // Server-Nachbau von normalizeAufmass() aus src/App.jsx, damit reine
  // Vereinheitlichungen alter Datensätze nicht als Änderung zählen.
  const normalizeAufmass = (data) => {
    const empty = () => ({
      transport: "",
      extraInfos: "",
      tatsaechlicheWerktage: "",
      einmessungWeggeschicktAm: "",
      materialbuchungErfolgtAm: "",
      proformaRechnungWeggeschicktAm: "",
      nachkalkulation: { stunden: "", gesamtHsw: "", gesamtMueller: "", subKosten: "" }
    })
    if (Array.isArray(data)) return { allgemein: empty(), masten: data }
    if (!data || typeof data !== "object") return { allgemein: empty(), masten: [] }
    const a = data.allgemein || {}
    const n = a.nachkalkulation || {}
    return {
      allgemein: {
        transport: a.transport || "",
        extraInfos: a.extraInfos || "",
        tatsaechlicheWerktage: a.tatsaechlicheWerktage || a.echteWerktage || "",
        einmessungWeggeschicktAm: a.einmessungWeggeschicktAm || "",
        materialbuchungErfolgtAm: a.materialbuchungErfolgtAm || "",
        proformaRechnungWeggeschicktAm: a.proformaRechnungWeggeschicktAm || "",
        nachkalkulation: Object.assign({ stunden: "", gesamtHsw: "", gesamtMueller: "", subKosten: "" }, n, {
          gesamtHsw: n.gesamtHsw || n.summeHsw || a.summeHsw || "",
          gesamtMueller: n.gesamtMueller || n.summeMueller || a.summeMueller || "",
          subKosten: n.subKosten || n.fremdkosten || a.subKosten || a.fremdkosten || ""
        })
      },
      masten: Array.isArray(data.masten) ? data.masten : []
    }
  }

  const deny = (label) => {
    throw new ForbiddenError(`Keine Berechtigung zum Ändern von „${label}“.`)
  }

  const checkAufmass = (original, record) => {
    const before = normalizeAufmass(parseJson(original.getString("aufmass")))
    const after = normalizeAufmass(parseJson(record.getString("aufmass")))
    if (stable(before.allgemein.nachkalkulation) !== stable(after.allgemein.nachkalkulation) &&
        !(editAufmass && perms.has("nachkalkulation"))) {
      deny("Nachkalkulation")
    }
    if (editAufmass) return
    // Ohne Aufmaß-Recht nur die Werte, die andere Reiter mitpflegen.
    const strip = (value) => {
      const copy = JSON.parse(JSON.stringify(value))
      if (editMasten) delete copy.allgemein.tatsaechlicheWerktage
      if (editStatus) delete copy.allgemein.proformaRechnungWeggeschicktAm
      return stable(copy)
    }
    if (strip(before) !== strip(after)) deny("Aufmaß")
  }

  const allgemeinFields = ["name", "address", "westnetz", "type", "pgk", "notes", "ab_hsw", "ab_mueller", "position"]
  const rules = {
    status: editStatus,
    statuses: editStatus,
    masten: editMasten,
    files: editDateien,
    fileSecurityLevels: editDateien,
    fileFolders: editDateien,
    log: anyTabEdit
  }
  for (const name of allgemeinFields) rules[name] = editAllgemein
  const labels = {
    statuses: "Status",
    fileSecurityLevels: "Dateien",
    fileFolders: "Dateien",
    files: "Dateien",
    log: "Protokoll"
  }
  const ignored = ["id", "created", "updated"]

  const original = e.record.original()
  for (const name of collection.fields.fieldNames()) {
    if (ignored.includes(name)) continue
    if (valueOf(original, name) === valueOf(e.record, name)) continue
    if (name === "aufmass") {
      checkAufmass(original, e.record)
      continue
    }
    if (rules[name] !== true) deny(labels[name] || name)
  }

  e.next()
}, "projects")
