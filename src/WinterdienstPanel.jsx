import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pb } from "./pocketbase";
import {
  ARTEN,
  PAUSCHALE_MODI,
  STATUS_OPTIONEN,
  STUNDENARTEN,
  berechneFortschritt,
  berechneMonat,
  getArbeitsstunden,
  getLeistungen,
  getLeistungLabel,
  getMengenfelder,
  getMinuten,
  getMonatsende,
  getNummerVorschlag,
  getPreisfelder,
  getSaisonLabel,
  getSaisonMonate,
  getSaisonStart,
  getStatusLabel,
  getStundenart,
  getStundenartVorschlag,
  istGesperrt,
  istSonntag,
  normalizeKonditionen,
  normalizeObjekte,
  normalizeStandort,
  parseStammdaten,
  parseZahl,
  sortStandorte
} from "./winterdienst.mjs";
import { VORLAGEN, erstelleNachweis, getDateiname, getVorlagenTyp, pruefeVorlage } from "./winterdienstExport.mjs";
import "./WinterdienstPanel.css";

const STANDORTE = "winterdienst_standorte";
const EINSAETZE = "winterdienst_einsaetze";
const MONATE = "winterdienst_monate";
const VORLAGEN_COLLECTION = "winterdienst_vorlagen";
const XLSX_TYP = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const formatZahl = (value) => Number(value || 0).toLocaleString("de-DE", { maximumFractionDigits: 2 });
const formatEuro = (value) =>
  (value === null ? "–" : Number(value).toLocaleString("de-DE", { style: "currency", currency: "EUR" }));
const zuText = (value) => (value === null || value === undefined ? "" : String(value).replace(".", ","));
const formatMonat = (monat, format = "short") => {
  const [jahr, m] = monat.split("-").map(Number);
  return new Date(jahr, m - 1, 1).toLocaleDateString("de-DE", { month: format, year: format === "long" ? "numeric" : "2-digit" });
};
const formatDatum = (datum) => {
  const [jahr, m, tag] = datum.split("-").map(Number);
  return new Date(jahr, m - 1, tag).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
};
const heuteIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const getStundenartLabel = (id) => STUNDENARTEN.find((art) => art.id === id)?.label || id;
const fehlerText = (error, fallback) => {
  const details = Object.values(error?.response?.data || {}).map((eintrag) => eintrag?.message).filter(Boolean).join(" ");
  if (error?.status === 403 || error?.status === 404) return "Keine Berechtigung oder Eintrag nicht mehr vorhanden.";
  return details ? `${fallback} ${details}` : fallback;
};

function StandortDialog({ standort, vorhandeneNummern, onSave, onClose }) {
  const [form, setForm] = useState(() => {
    const start = normalizeStandort(standort || {});
    return {
      ...start,
      objekte: start.objekte.join("\n"),
      konditionen: (start.konditionen.length ? start.konditionen : normalizeKonditionen([{}], start.art))
        .map((k) => Object.fromEntries(Object.entries(k).map(([key, wert]) => [key, typeof wert === "boolean" ? wert : zuText(wert)])))
    };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (feld, wert) => setForm((prev) => ({ ...prev, [feld]: wert }));
  const setPreis = (index, feld, wert) => setForm((prev) => ({
    ...prev,
    konditionen: prev.konditionen.map((k, i) => (i === index ? { ...k, [feld]: wert } : k))
  }));
  const close = () => { if (!busy) onClose(); };

  const speichern = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (vorhandeneNummern.includes(form.nr.trim())) { setError("Diese Nummer ist schon vergeben."); return; }
    for (const k of form.konditionen) {
      if (["ab", "bis"].some((feld) => k[feld] && !/^\d{4}-(0[1-9]|1[0-2])$/.test(k[feld]))) {
        setError("Monate bitte im Format JJJJ-MM angeben."); return;
      }
      if (k.ab && k.bis && k.ab > k.bis) { setError("„Gültig bis“ liegt vor „Gültig ab“."); return; }
      const ungueltig = getPreisfelder(form.art).find(({ id }) => {
        const zahl = parseZahl(k[id]);
        return String(k[id] ?? "").trim() && (zahl === null || zahl < 0);
      });
      if (ungueltig) { setError(`Ungültiger Wert bei „${ungueltig.label}“.`); return; }
    }
    setBusy(true);
    setError("");
    try {
      await onSave(normalizeStandort({ ...form, objekte: form.objekte.split("\n") }));
      onClose();
    } catch (saveError) {
      setError(fehlerText(saveError, "Standort konnte nicht gespeichert werden."));
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="admin-security-overlay admin-create-overlay"
      role="presentation"
      onMouseDown={close}
      onClick={(event) => event.stopPropagation()}
    >
      <section
        className="admin-security-dialog wd-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wd-standort-titel"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            close();
          }
        }}
      >
        <div className="admin-security-header">
          <h3 id="wd-standort-titel">{standort ? "Standort bearbeiten" : "Standort anlegen"}</h3>
          <button type="button" className="admin-security-close" aria-label="Popup schließen" disabled={busy} onClick={close}>×</button>
        </div>
        {error && <div role="alert" className="admin-error">{error}</div>}
        <form className="wd-form" onSubmit={speichern}>
          <label className="wd-feld">
            <span>Nr.</span>
            <input className="admin-input" required autoFocus maxLength={10} value={form.nr} onChange={(e) => set("nr", e.target.value)} />
          </label>
          <label className="wd-feld wd-feld-breit">
            <span>Standort</span>
            <input className="admin-input" required maxLength={200} value={form.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className="wd-feld wd-feld-breit">
            <span>Ausgeführt von</span>
            <input className="admin-input" maxLength={200} value={form.ausgefuehrtVon} onChange={(e) => set("ausgefuehrtVon", e.target.value)} />
          </label>
          <label className="wd-feld wd-feld-breit">
            <span>Abrechnungsweg</span>
            <input className="admin-input" maxLength={300} value={form.abrechnungsweg} onChange={(e) => set("abrechnungsweg", e.target.value)} />
          </label>
          <label className="wd-feld wd-feld-voll">
            <span>Nachweis / Ablauf</span>
            <textarea className="admin-input" rows={3} maxLength={2000} value={form.nachweis} onChange={(e) => set("nachweis", e.target.value)} />
          </label>
          <label className="wd-feld wd-feld-voll">
            <span>Abrechnungsart</span>
            <select className="admin-input" value={form.art} onChange={(e) => set("art", e.target.value)}>
              {ARTEN.map((art) => <option key={art.id} value={art.id}>{art.label}</option>)}
            </select>
          </label>
          {["einsatz", "umspannwerk"].includes(form.art) && (
            <label className="wd-feld wd-feld-voll">
              <span>
                {form.art === "umspannwerk"
                  ? "Blöcke auf dem Stundenzettel (einer pro Zeile; leer = jeder Einsatz einzeln mit Datum)"
                  : "Adressen (eine pro Zeile, nur bei mehreren Objekten)"}
              </span>
              <textarea className="admin-input" rows={3} value={form.objekte} onChange={(e) => set("objekte", e.target.value)} />
            </label>
          )}

          <div className="wd-feld-voll">
            <h4 className="admin-section-title">Preise (netto)</h4>
            {form.konditionen.map((k, index) => (
              <fieldset className="wd-preisstand" key={index}>
                <legend>Preisstand {index + 1}</legend>
                <label className="wd-feld">
                  <span>Gültig ab (leer = immer)</span>
                  <input className="admin-input" type="month" placeholder="JJJJ-MM" value={k.ab || ""} onChange={(e) => setPreis(index, "ab", e.target.value)} />
                </label>
                <label className="wd-feld">
                  <span>Gültig bis (leer = offen)</span>
                  <input className="admin-input" type="month" placeholder="JJJJ-MM" value={k.bis || ""} onChange={(e) => setPreis(index, "bis", e.target.value)} />
                </label>
                {getPreisfelder(form.art).map((feld) => (
                  <label className="wd-feld" key={feld.id}>
                    <span>{feld.label}</span>
                    <input className="admin-input" inputMode="decimal" value={k[feld.id] ?? ""} onChange={(e) => setPreis(index, feld.id, e.target.value)} />
                  </label>
                ))}
                {form.art === "einsatz" && (
                  <>
                    <label className="wd-feld">
                      <span>Pauschale gilt</span>
                      <select className="admin-input" value={k.pauschaleModus || "zusaetzlich"} onChange={(e) => setPreis(index, "pauschaleModus", e.target.value)}>
                        {PAUSCHALE_MODI.map((modus) => <option key={modus.id} value={modus.id}>{modus.label}</option>)}
                      </select>
                    </label>
                    <label className="wd-check">
                      <input type="checkbox" checked={k.pauschaleJeObjekt !== false} onChange={(e) => setPreis(index, "pauschaleJeObjekt", e.target.checked)} />
                      <span>Einsätze und Pauschale je Adresse zählen</span>
                    </label>
                  </>
                )}
                {form.konditionen.length > 1 && (
                  <button
                    type="button"
                    className="admin-icon-button admin-icon-button-danger wd-preisstand-entfernen"
                    title={`Preisstand ${index + 1} entfernen`}
                    aria-label={`Preisstand ${index + 1} entfernen`}
                    onClick={() => set("konditionen", form.konditionen.filter((_, i) => i !== index))}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                )}
              </fieldset>
            ))}
            <button type="button" className="admin-button admin-button-secondary wd-button" onClick={() => set("konditionen", [...form.konditionen, {}])}>
              Weiteren Preisstand hinzufügen
            </button>
          </div>

          <label className="wd-check wd-feld-voll">
            <input type="checkbox" checked={form.inaktiv} onChange={(e) => set("inaktiv", e.target.checked)} />
            <span>Standort ist inaktiv (wird in der Übersicht ausgeblendet)</span>
          </label>
          <div className="admin-create-actions wd-feld-voll">
            <button type="button" className="admin-button admin-button-secondary" disabled={busy} onClick={close}>Abbrechen</button>
            <button type="submit" className="admin-button admin-button-primary" disabled={busy}>{busy ? "Wird gespeichert…" : "Speichern"}</button>
          </div>
        </form>
      </section>
    </div>,
    document.body
  );
}

function EinsatzForm({ standort, monat, bisherige, onCreate }) {
  const letzter = bisherige[bisherige.length - 1];
  const leistungen = getLeistungen(standort.art);
  const felder = getMengenfelder(standort.art);
  const objekte = normalizeObjekte(standort.objekte);
  // Übliche Mengen aus der Ablaufbeschreibung, bleiben im Formular änderbar.
  const vorgabe = (leistung) => (standort.art !== "umspannwerk" ? {}
    : leistung === "komplett" ? { baggerStunden: "3,5", salz: "3" } : { baggerStunden: "1", salz: "1" });
  const mitZeiten = standort.art === "umspannwerk";
  const mitStundenart = standort.art === "aufmass";
  // Mengen und Zeiten wiederholen sich meist, daher vom letzten Einsatz übernehmen.
  const vomLetzten = (einsatz) => {
    const leistung = einsatz?.leistung || leistungen[0].id;
    return {
      leistung,
      beginn: einsatz?.beginn || "",
      ende: einsatz?.ende || "",
      ...(einsatz && standort.art !== "stationen"
        ? Object.fromEntries(felder.map(({ id }) => [id, einsatz[id] ? zuText(einsatz[id]) : ""]))
        : vorgabe(leistung))
    };
  };
  const [form, setForm] = useState(() => ({
    datum: heuteIso().startsWith(monat) ? heuteIso() : `${monat}-01`,
    objekt: objekte.length === 1 ? objekte[0] : "",
    bemerkung: "",
    stundenart: "",
    ...vomLetzten(letzter)
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (feld, wert) => setForm((prev) => ({ ...prev, [feld]: wert }));
  // Jedes Umspannwerk hat eigene übliche Zeiten und Mengen.
  const setObjekt = (objekt) => setForm((prev) => ({
    ...prev,
    objekt,
    ...(mitZeiten && objekt ? vomLetzten(bisherige.filter((einsatz) => einsatz.objekt === objekt).pop()) : {})
  }));
  // Stunden zählen beim Umspannwerk nur für das komplette Umspannwerk.
  const sichtbar = felder.filter((feld) => !(standort.art === "umspannwerk" && feld.id === "stunden" && form.leistung !== "komplett"));

  const speichern = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!form.datum.startsWith(monat)) { setError("Das Datum liegt nicht in diesem Monat."); return; }
    const daten = { standort: standort.id, datum: form.datum, leistung: form.leistung, objekt: form.objekt, bemerkung: form.bemerkung.trim() };
    for (const feld of sichtbar) {
      const zahl = parseZahl(form[feld.id]);
      if (String(form[feld.id] ?? "").trim() && (zahl === null || zahl < 0)) { setError(`Ungültiger Wert bei „${feld.label}“.`); return; }
      daten[feld.id] = zahl ?? 0;
    }
    if (mitZeiten) {
      if (!form.beginn !== !form.ende) { setError("Bitte Beginn und Ende angeben oder beide Felder leer lassen."); return; }
      if ([form.beginn, form.ende].some((zeit) => zeit && getMinuten(zeit) === null)) { setError("Uhrzeiten bitte im Format HH:MM angeben."); return; }
      daten.beginn = form.beginn;
      daten.ende = form.ende;
    }
    if (mitStundenart) {
      if (!daten.stunden && !daten.salz) { setError("Bitte Stunden oder Streugut angeben."); return; }
      daten.stundenart = form.stundenart;
    }
    if (standort.art === "stationen" && !daten.anzahl) { setError("Bitte die Anzahl der Stationen angeben."); return; }
    setBusy(true);
    setError("");
    try {
      await onCreate(daten);
      setForm((prev) => ({ ...prev, bemerkung: "", stundenart: "", ...(standort.art === "stationen" ? { anzahl: "" } : {}) }));
    } catch (saveError) {
      setError(fehlerText(saveError, "Einsatz konnte nicht gespeichert werden."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="wd-einsatz-form" onSubmit={speichern}>
      {error && <div role="alert" className="admin-error wd-form-fehler">{error}</div>}
      <label className="wd-feld">
        <span>Datum</span>
        <input className="admin-input" type="date" required min={`${monat}-01`} max={getMonatsende(monat)} value={form.datum} onChange={(e) => set("datum", e.target.value)} />
      </label>
      {objekte.length > 0 && (
        <label className="wd-feld wd-feld-objekt">
          <span>{mitZeiten ? "Umspannwerk" : "Adresse"}</span>
          <select className="admin-input" required value={form.objekt} onChange={(e) => setObjekt(e.target.value)}>
            <option value="">Bitte wählen</option>
            {objekte.map((objekt) => <option key={objekt} value={objekt}>{objekt}</option>)}
          </select>
        </label>
      )}
      {leistungen.length > 1 && (
        <label className="wd-feld">
          <span>Leistung</span>
          <select className="admin-input" value={form.leistung} onChange={(e) => setForm((prev) => ({ ...prev, leistung: e.target.value, ...vorgabe(e.target.value) }))}>
            {leistungen.map((leistung) => <option key={leistung.id} value={leistung.id}>{leistung.label}</option>)}
          </select>
        </label>
      )}
      {mitZeiten && [["beginn", "Beginn"], ["ende", "Ende"]].map(([id, label]) => (
        <label className="wd-feld wd-feld-zeit" key={id}>
          <span>{label}</span>
          <input className="admin-input" type="time" value={form[id]} onChange={(e) => set(id, e.target.value)} />
        </label>
      ))}
      {mitStundenart && (
        <label className="wd-feld">
          <span>Stundenart</span>
          <select className="admin-input" value={form.stundenart} onChange={(e) => set("stundenart", e.target.value)}>
            <option value="">{form.datum ? `Automatisch: ${getStundenartLabel(getStundenartVorschlag(form.datum))}` : "Automatisch"}</option>
            {STUNDENARTEN.map((art) => <option key={art.id} value={art.id}>{art.label}</option>)}
          </select>
        </label>
      )}
      {sichtbar.map((feld) => (
        <label className="wd-feld" key={feld.id}>
          <span>{feld.label}</span>
          <input className="admin-input" inputMode="decimal" value={form[feld.id] ?? ""} onChange={(e) => set(feld.id, e.target.value)} />
        </label>
      ))}
      <label className="wd-feld wd-feld-objekt">
        <span>Bemerkung</span>
        <input className="admin-input" maxLength={1000} value={form.bemerkung} onChange={(e) => set("bemerkung", e.target.value)} />
      </label>
      <button type="submit" className="admin-button admin-button-primary wd-button" disabled={busy}>
        {busy ? "Wird gespeichert…" : "Einsatz eintragen"}
      </button>
    </form>
  );
}

function PositionenTabelle({ titel, positionen, summe }) {
  if (positionen.length === 0) return null;
  return (
    <>
      <h4 className="admin-section-title">{titel}</h4>
      <div className="admin-table-scroll">
        <table className="admin-table wd-positionen">
          <thead>
            <tr><th scope="col">Position</th><th scope="col">Menge</th><th scope="col">Einzelpreis</th><th scope="col">Betrag</th></tr>
          </thead>
          <tbody>
            {positionen.map((position) => (
              <tr key={position.text}>
                <td>{position.text}</td>
                <td>{formatZahl(position.menge)} {position.einheit}</td>
                <td>{formatEuro(position.preis)}</td>
                <td>{formatEuro(position.betrag)}</td>
              </tr>
            ))}
            <tr className="wd-summe"><td colSpan={3}>Summe netto</td><td>{formatEuro(summe)}</td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

function StatusSelect({ status, label, disabled, onChange }) {
  return (
    <select
      className={`admin-input wd-status wd-status-${status}`}
      aria-label={label}
      value={status}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {STATUS_OPTIONEN.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  );
}

function NachweisExport({ typ, monat, eintrag, vorlage, anzahl, saving, onVorlage, onExport }) {
  const label = VORLAGEN.find((eintragTyp) => eintragTyp.typ === typ).label;
  const [nummer, setNummer] = useState(eintrag?.nummer || getNummerVorschlag(monat));
  const [unterschrift, setUnterschrift] = useState(true);
  const dateiRef = useRef(null);
  useEffect(() => { if (eintrag?.nummer) setNummer(eintrag.nummer); }, [eintrag?.nummer]);
  return (
    <>
      <h4 className="admin-section-title">{label} für den Kunden</h4>
      <div className="wd-nachweis">
        {typ === "aufmass" && (
          <label className="wd-feld">
            <span>Aufmaß-Nr. (Vorschlag prüfen)</span>
            <input className="admin-input" maxLength={40} value={nummer} onChange={(e) => setNummer(e.target.value)} />
          </label>
        )}
        <label className="wd-check">
          <input type="checkbox" checked={unterschrift} onChange={(e) => setUnterschrift(e.target.checked)} />
          <span>Unterschrift aus der Vorlage übernehmen</span>
        </label>
        <button
          type="button"
          className="admin-button admin-button-primary wd-button"
          disabled={saving || !vorlage || anzahl === 0 || (typ === "aufmass" && !nummer.trim())}
          onClick={() => onExport({ nummer: nummer.trim(), unterschrift })}
        >
          {label} exportieren
        </button>
        <button type="button" className="admin-button admin-button-secondary wd-button" disabled={saving} onClick={() => dateiRef.current?.click()}>
          {vorlage ? "Vorlage ersetzen" : "Vorlage hinterlegen"}
        </button>
        <input
          ref={dateiRef}
          type="file"
          accept=".xlsx"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onVorlage(file);
          }}
        />
        {!vorlage && <p className="admin-muted">Für den Export einmalig eine ausgefüllte Excel-Datei als Vorlage hinterlegen.</p>}
        {vorlage && anzahl === 0 && <p className="admin-muted">Ohne Einsätze gibt es nichts zu exportieren.</p>}
      </div>
    </>
  );
}

function MonatDetail({ standort, monat, eintrag, einsaetze, vorlage, canEdit, saving, onStatus, onBemerkung, onCreate, onDelete, onVorlage, onExport }) {
  const status = eintrag?.status || "offen";
  const gesperrt = istGesperrt(status);
  const [bemerkung, setBemerkung] = useState(eintrag?.bemerkung || "");
  useEffect(() => { setBemerkung(eintrag?.bemerkung || ""); }, [eintrag?.bemerkung]);
  const liste = einsaetze
    .filter((e) => e.standort === standort.id && e.datum.startsWith(monat))
    .sort((a, b) => a.datum.localeCompare(b.datum));
  const abrechnung = berechneMonat(standort, einsaetze, monat);
  const felder = getMengenfelder(standort.art);
  const mitAdresse = liste.some((einsatz) => einsatz.objekt);
  const mitZeiten = standort.art === "umspannwerk";
  const mitStundenart = standort.art === "aufmass";
  const nachweisTyp = getVorlagenTyp(standort);
  const bisherige = einsaetze.filter((e) => e.standort === standort.id).sort((a, b) => a.datum.localeCompare(b.datum));

  return (
    <div className="wd-detail">
      <dl className="wd-info">
        <div><dt>Ausgeführt von</dt><dd>{standort.ausgefuehrtVon || "–"}</dd></div>
        <div><dt>Abrechnungsweg</dt><dd>{standort.abrechnungsweg || "–"}</dd></div>
        <div className="wd-info-breit"><dt>Nachweis / Ablauf</dt><dd>{standort.nachweis || "–"}</dd></div>
        <div>
          <dt>Status</dt>
          <dd><StatusSelect status={status} label="Status des Monats" disabled={!canEdit || saving} onChange={onStatus} /></dd>
        </div>
      </dl>

      <h4 className="admin-section-title">Einsätze ({liste.length})</h4>
      {canEdit && !gesperrt && <EinsatzForm key={`${standort.id}-${monat}`} standort={standort} monat={monat} bisherige={bisherige} onCreate={onCreate} />}
      {gesperrt && (
        <p className="admin-muted">Status „{getStatusLabel(status)}“: Einsätze sind gesperrt. Zum Ändern zuerst den Status zurücksetzen.</p>
      )}
      {status === "kein_einsatz" && liste.length > 0 && (
        <div role="alert" className="wd-hinweis">Der Monat steht auf „Kein Einsatz“, es sind aber Einsätze eingetragen.</div>
      )}
      {liste.length === 0 ? <p className="admin-muted">Noch keine Einsätze eingetragen.</p> : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Datum</th>
                <th scope="col">Leistung</th>
                {mitAdresse && <th scope="col">{mitZeiten ? "Umspannwerk" : "Adresse"}</th>}
                {mitZeiten && <><th scope="col">Beginn</th><th scope="col">Ende</th></>}
                {mitStundenart && <th scope="col">Stundenart</th>}
                {felder.map((feld) => <th scope="col" key={feld.id}>{feld.label}</th>)}
                <th scope="col">Bemerkung</th>
                {canEdit && !gesperrt && <th aria-label="Aktionen"></th>}
              </tr>
            </thead>
            <tbody>
              {liste.map((einsatz) => (
                <tr key={einsatz.id}>
                  <td className="wd-nowrap">{formatDatum(einsatz.datum)}{istSonntag(einsatz.datum) && <span className="wd-badge">Sonntag</span>}</td>
                  <td>{getLeistungLabel(einsatz.leistung)}</td>
                  {mitAdresse && <td>{einsatz.objekt || "–"}</td>}
                  {mitZeiten && <><td>{einsatz.beginn || "–"}</td><td>{einsatz.ende || "–"}</td></>}
                  {mitStundenart && <td>{getStundenartLabel(getStundenart(einsatz))}</td>}
                  {felder.map((feld) => <td key={feld.id}>{formatZahl(feld.id === "stunden" ? getArbeitsstunden(einsatz) : einsatz[feld.id]).replace(/^0$/, "–")}</td>)}
                  <td className="wd-umbruch">{einsatz.bemerkung || "–"}</td>
                  {canEdit && !gesperrt && (
                    <td className="admin-actions-cell">
                      <button
                        type="button"
                        className="admin-icon-button admin-icon-button-danger"
                        title="Einsatz löschen"
                        aria-label={`Einsatz vom ${formatDatum(einsatz.datum)} löschen`}
                        disabled={saving}
                        onClick={() => onDelete(einsatz)}
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {abrechnung.hinweise.map((hinweis) => <div key={hinweis} className="wd-hinweis">{hinweis}</div>)}
      <PositionenTabelle titel="Abrechnung an Kunden" positionen={abrechnung.erloese} summe={abrechnung.erloesSumme} />
      <PositionenTabelle titel="Kosten Subunternehmer" positionen={abrechnung.kosten} summe={abrechnung.kostenSumme} />

      {canEdit && nachweisTyp && (
        <NachweisExport
          typ={nachweisTyp}
          monat={monat}
          eintrag={eintrag}
          vorlage={vorlage}
          anzahl={liste.length}
          saving={saving}
          onVorlage={(file) => onVorlage(nachweisTyp, file)}
          onExport={(optionen) => onExport(nachweisTyp, optionen)}
        />
      )}

      <label className="wd-feld wd-bemerkung">
        <span>Bemerkung zum Monat</span>
        <textarea
          className="admin-input"
          rows={2}
          maxLength={2000}
          value={bemerkung}
          disabled={!canEdit || saving}
          onChange={(e) => setBemerkung(e.target.value)}
          onBlur={() => { if (bemerkung.trim() !== (eintrag?.bemerkung || "")) onBemerkung(bemerkung.trim()); }}
        />
      </label>
    </div>
  );
}

// Inhalt des Tabs „Winterdienst“ in den Einstellungen.
export default function WinterdienstPanel({ canEdit, canDelete, setToast, requestConfirmation }) {
  const aktuelleSaison = getSaisonStart();
  const [startjahr, setStartjahr] = useState(aktuelleSaison);
  const [daten, setDaten] = useState({ standorte: [], einsaetze: [], monate: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [auswahl, setAuswahl] = useState(null);
  const [vorlagen, setVorlagen] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [inaktiveZeigen, setInaktiveZeigen] = useState(false);
  const importRef = useRef(null);
  const saisonMonate = useMemo(() => getSaisonMonate(startjahr), [startjahr]);

  useEffect(() => {
    let active = true;
    const von = saisonMonate[0];
    const bis = saisonMonate[saisonMonate.length - 1];
    setLoading(true);
    setError("");
    Promise.all([
      pb.collection(STANDORTE).getFullList({ requestKey: null }),
      pb.collection(EINSAETZE).getFullList({ filter: pb.filter("datum >= {:von} && datum <= {:bis}", { von: `${von}-01`, bis: getMonatsende(bis) }), requestKey: null }),
      pb.collection(MONATE).getFullList({ filter: pb.filter("monat >= {:von} && monat <= {:bis}", { von, bis }), requestKey: null })
    ])
      .then(([standorte, einsaetze, monate]) => { if (active) setDaten({ standorte, einsaetze, monate }); })
      .catch((loadError) => {
        console.error("Winterdienst konnte nicht geladen werden:", loadError);
        if (!active) return;
        setDaten({ standorte: [], einsaetze: [], monate: [] });
        setError("Winterdienst konnte nicht geladen werden.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [saisonMonate]);

  useEffect(() => {
    if (!canEdit) { setVorlagen([]); return undefined; }
    let active = true;
    pb.collection(VORLAGEN_COLLECTION).getFullList({ requestKey: null })
      .then((liste) => { if (active) setVorlagen(liste); })
      .catch((loadError) => console.error("Winterdienst-Vorlagen konnten nicht geladen werden:", loadError));
    return () => { active = false; };
  }, [canEdit]);

  const alleStandorte = sortStandorte(daten.standorte);
  const standorte = alleStandorte.filter((standort) => inaktiveZeigen || !standort.inaktiv);
  const getEintrag = (standortId, monat) => daten.monate.find((m) => m.standort === standortId && m.monat === monat);
  const getStatus = (standortId, monat) => getEintrag(standortId, monat)?.status || "offen";
  const gewaehlt = auswahl && alleStandorte.find((standort) => standort.id === auswahl.standort);
  const ersetze = (liste, record) => [...liste.filter((eintrag) => eintrag.id !== record.id), record];

  const speichereMonat = async (standortId, monat, werte) => {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      const collection = pb.collection(MONATE);
      let eintrag = getEintrag(standortId, monat);
      let record;
      if (!eintrag) {
        try {
          record = await collection.create({ standort: standortId, monat, status: "offen", ...werte });
        } catch (createError) {
          // Jemand anderes hat den Monat inzwischen angelegt.
          if (createError?.status !== 400) throw createError;
          eintrag = await collection.getFirstListItem(
            pb.filter("standort = {:standortId} && monat = {:monat}", { standortId, monat }),
            { requestKey: null }
          );
        }
      }
      if (!record) record = await collection.update(eintrag.id, werte);
      setDaten((prev) => ({ ...prev, monate: ersetze(prev.monate, record) }));
    } catch (saveError) {
      console.error("Winterdienst-Monat konnte nicht gespeichert werden:", saveError);
      setToast(`❌ ${fehlerText(saveError, "Speichern fehlgeschlagen.")}`);
    } finally {
      setSaving(false);
    }
  };

  const erstelleEinsatz = async (werte) => {
    const record = await pb.collection(EINSAETZE).create(werte);
    setDaten((prev) => ({ ...prev, einsaetze: ersetze(prev.einsaetze, record) }));
  };

  const loescheEinsatz = async (einsatz) => {
    if (!await requestConfirmation(`Einsatz vom ${formatDatum(einsatz.datum)} wirklich löschen?`, "Einsatz löschen?")) return;
    setSaving(true);
    try {
      await pb.collection(EINSAETZE).delete(einsatz.id);
      setDaten((prev) => ({ ...prev, einsaetze: prev.einsaetze.filter((e) => e.id !== einsatz.id) }));
    } catch (deleteError) {
      setToast(`❌ ${fehlerText(deleteError, "Einsatz konnte nicht gelöscht werden.")}`);
    } finally {
      setSaving(false);
    }
  };

  const loescheStandort = async (standort) => {
    if (!canDelete || saving) return;
    setSaving(true);
    try {
      // Auch Einsätze anderer Saisons zählen, sie werden mitgelöscht.
      const { totalItems } = await pb.collection(EINSAETZE).getList(1, 1, { filter: pb.filter("standort = {:id}", { id: standort.id }), requestKey: null });
      const folgen = totalItems === 0
        ? "Der Monatsstatus aller Saisons wird mitgelöscht."
        : `Dabei ${totalItems === 1 ? "wird 1 Einsatz" : `werden ${totalItems} Einsätze`} und der Monatsstatus aller Saisons mitgelöscht.`;
      if (!await requestConfirmation(`„${standort.nr} · ${standort.name}“ endgültig löschen? ${folgen} Das lässt sich nicht rückgängig machen. Wird der Standort nur nicht mehr gebraucht, setze ihn stattdessen auf inaktiv.`, "Standort löschen?")) return;
      await pb.collection(STANDORTE).delete(standort.id);
      setAuswahl(null);
      setDaten((prev) => ({
        standorte: prev.standorte.filter((s) => s.id !== standort.id),
        einsaetze: prev.einsaetze.filter((e) => e.standort !== standort.id),
        monate: prev.monate.filter((m) => m.standort !== standort.id)
      }));
      setToast("✅ Standort gelöscht");
    } catch (deleteError) {
      setToast(`❌ ${fehlerText(deleteError, "Standort konnte nicht gelöscht werden.")}`);
    } finally {
      setSaving(false);
    }
  };

  const speichereVorlage = async (typ, file) => {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      pruefeVorlage(await import("xlsx"), typ, new Uint8Array(await file.arrayBuffer()));
      const collection = pb.collection(VORLAGEN_COLLECTION);
      const vorhanden = vorlagen.find((vorlage) => vorlage.typ === typ);
      const datei = new File([file], file.name, { type: XLSX_TYP });
      const record = vorhanden ? await collection.update(vorhanden.id, { datei }) : await collection.create({ typ, datei });
      setVorlagen((prev) => ersetze(prev, record));
      setToast("✅ Vorlage gespeichert");
    } catch (uploadError) {
      const text = uploadError?.status !== undefined ? fehlerText(uploadError, "Vorlage konnte nicht gespeichert werden.") : uploadError.message;
      setToast(`❌ ${text}`);
    } finally {
      setSaving(false);
    }
  };

  const exportiereNachweis = async (typ, standort, monat, { nummer, unterschrift }) => {
    const vorlage = vorlagen.find((eintrag) => eintrag.typ === typ);
    if (!vorlage || saving) return;
    setSaving(true);
    try {
      const token = await pb.files.getToken();
      const antwort = await fetch(pb.files.getURL(vorlage, vorlage.datei, { token }));
      if (!antwort.ok) throw new Error("Die Vorlage konnte nicht geladen werden.");
      const inhalt = erstelleNachweis(await import("xlsx"), typ, new Uint8Array(await antwort.arrayBuffer()), {
        standort,
        monat,
        einsaetze: daten.einsaetze.filter((e) => e.datum.startsWith(monat) && e.standort === standort.id),
        nummer,
        unterschrift,
        ausgestellt: new Date()
      });
      const url = URL.createObjectURL(new Blob([inhalt], { type: XLSX_TYP }));
      const link = document.createElement("a");
      link.href = url;
      link.download = getDateiname(typ, standort, monat);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setToast(`✅ ${link.download} erstellt`);
    } catch (exportError) {
      console.error("Winterdienst-Nachweis fehlgeschlagen:", exportError);
      setToast(`❌ ${exportError?.status !== undefined ? fehlerText(exportError, "Export fehlgeschlagen.") : exportError.message}`);
      return;
    } finally {
      setSaving(false);
    }
    if (typ === "aufmass" && getEintrag(standort.id, monat)?.nummer !== nummer) await speichereMonat(standort.id, monat, { nummer });
  };

  const speichereStandort = async (werte) => {
    const collection = pb.collection(STANDORTE);
    const record = dialog?.standort ? await collection.update(dialog.standort.id, werte) : await collection.create(werte);
    setDaten((prev) => ({ ...prev, standorte: ersetze(prev.standorte, record) }));
  };

  const importiere = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || saving) return;
    setSaving(true);
    const neu = [];
    let uebersprungen = 0;
    try {
      const vorhanden = new Set(daten.standorte.map((standort) => standort.nr));
      for (const standort of parseStammdaten(await file.text())) {
        // Vorhandene Standorte bleiben unverändert, damit gepflegte Preise nicht überschrieben werden.
        if (vorhanden.has(standort.nr)) { uebersprungen += 1; continue; }
        neu.push(await pb.collection(STANDORTE).create(standort));
      }
      setToast(`✅ ${neu.length} Standorte importiert${uebersprungen ? `, ${uebersprungen} schon vorhanden` : ""}`);
    } catch (importError) {
      const text = importError?.status !== undefined ? fehlerText(importError, "Import abgebrochen.") : importError.message;
      setToast(`❌ ${text}${neu.length ? ` ${neu.length} Standorte wurden bereits angelegt.` : ""}`);
    } finally {
      if (neu.length) setDaten((prev) => ({ ...prev, standorte: [...prev.standorte, ...neu] }));
      setSaving(false);
    }
  };

  const exportiere = async () => {
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.utils.book_new();
      const addSheet = (name, zeilen, breiten) => {
        const sheet = XLSX.utils.aoa_to_sheet(zeilen);
        sheet["!cols"] = breiten.map((wch) => ({ wch }));
        XLSX.utils.book_append_sheet(workbook, sheet, name);
      };
      addSheet("Checkliste", [
        ["Nr.", "Standort", "Ausgeführt von", "Abrechnungsweg", "Nachweis / Ablauf", ...saisonMonate.map((m) => formatMonat(m)), "Fortschritt %"],
        ...standorte.map((s) => [
          s.nr, s.name, s.ausgefuehrtVon, s.abrechnungsweg, s.nachweis,
          ...saisonMonate.map((m) => getStatusLabel(getStatus(s.id, m))),
          berechneFortschritt(saisonMonate.map((m) => getStatus(s.id, m)))
        ])
      ], [6, 46, 28, 36, 50, ...saisonMonate.map(() => 22), 14]);
      const positionen = saisonMonate.flatMap((m) => standorte.flatMap((s) => {
        const abrechnung = berechneMonat(s, daten.einsaetze, m);
        return [["Kunde", abrechnung.erloese], ["Subunternehmer", abrechnung.kosten]].flatMap(([seite, liste]) =>
          liste.map((p) => [formatMonat(m), s.nr, s.name, seite, p.text, p.menge, p.einheit, p.preis, p.betrag]));
      }));
      addSheet("Abrechnung", [
        ["Monat", "Nr.", "Standort", "Seite", "Position", "Menge", "Einheit", "Einzelpreis netto", "Betrag netto"],
        ...positionen
      ], [10, 6, 46, 16, 50, 10, 10, 18, 14]);
      const nachId = new Map(standorte.map((s) => [s.id, s]));
      addSheet("Einsätze", [
        ["Datum", "Nr.", "Standort", "Adresse", "Leistung", "Stationen", "Stunden", "Mobilbagger Std.", "Salz Stk.", "Sonntag", "Bemerkung"],
        ...daten.einsaetze.filter((e) => nachId.has(e.standort)).sort((a, b) => a.datum.localeCompare(b.datum)).map((e) => [
          e.datum.split("-").reverse().join("."), nachId.get(e.standort).nr, nachId.get(e.standort).name, e.objekt, getLeistungLabel(e.leistung),
          e.anzahl || "", e.stunden || "", e.baggerStunden || "", e.salz || "", istSonntag(e.datum) ? "ja" : "", e.bemerkung
        ])
      ], [12, 6, 46, 36, 26, 10, 10, 16, 10, 10, 40]);
      XLSX.writeFile(workbook, `Winterdienst_${getSaisonLabel(startjahr).replace("/", "-")}.xlsx`);
      setToast("✅ Winterdienst-Export erstellt");
    } catch (exportError) {
      console.error("Winterdienst-Export fehlgeschlagen:", exportError);
      setToast("❌ Excel-Export fehlgeschlagen");
    }
  };

  const importButton = (
    <button type="button" className="admin-button admin-button-secondary wd-button" disabled={saving || loading} onClick={() => importRef.current?.click()}>
      Standorte importieren
    </button>
  );
  const saisons = [...new Set([aktuelleSaison + 1, aktuelleSaison, aktuelleSaison - 1, aktuelleSaison - 2, startjahr])].sort((a, b) => b - a);

  return (
    <div className="winterdienst">
      <div className="wd-kopf">
        <h4 className="wd-titel">Winterdienst{canEdit ? "" : " (nur Ansicht)"}</h4>
        <div className="wd-aktionen">
          <label className="wd-saison">
            <span>Saison</span>
            <select className="admin-input" value={startjahr} onChange={(e) => { setAuswahl(null); setStartjahr(Number(e.target.value)); }}>
              {saisons.map((jahr) => <option key={jahr} value={jahr}>{getSaisonLabel(jahr)}</option>)}
            </select>
          </label>
          {canEdit && (
            <>
              <button type="button" className="admin-button admin-button-primary wd-button" disabled={loading} onClick={() => setDialog({ standort: null })}>Standort anlegen</button>
              {importButton}
              <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={importiere} />
            </>
          )}
          <button type="button" className="admin-button admin-button-secondary wd-button" disabled={loading || standorte.length === 0} onClick={exportiere}>Excel Export</button>
        </div>
      </div>

      <div className="wd-inhalt">
        {error && <div role="alert" className="admin-error">{error}</div>}
        {loading && <p className="admin-muted" role="status">Winterdienst wird geladen…</p>}

        {!loading && !error && gewaehlt && (
          <>
            <div className="wd-detail-kopf">
              <button type="button" className="admin-button admin-button-secondary wd-button" onClick={() => setAuswahl(null)}>← Übersicht</button>
              <h4 className="wd-detail-titel">{gewaehlt.nr} · {gewaehlt.name}</h4>
              <label className="wd-saison">
                <span>Monat</span>
                <select className="admin-input" value={auswahl.monat} onChange={(e) => setAuswahl({ ...auswahl, monat: e.target.value })}>
                  {saisonMonate.map((monat) => <option key={monat} value={monat}>{formatMonat(monat, "long")}</option>)}
                </select>
              </label>
              {canEdit && (
                <button type="button" className="admin-button admin-button-secondary wd-button" onClick={() => setDialog({ standort: gewaehlt })}>
                  Standort und Preise bearbeiten
                </button>
              )}
              {canDelete && (
                <button type="button" className="admin-button admin-button-danger wd-button" disabled={saving} onClick={() => loescheStandort(gewaehlt)}>
                  Standort löschen
                </button>
              )}
            </div>
            <MonatDetail
              key={`${gewaehlt.id}-${auswahl.monat}`}
              standort={gewaehlt}
              monat={auswahl.monat}
              eintrag={getEintrag(gewaehlt.id, auswahl.monat)}
              einsaetze={daten.einsaetze}
              vorlage={vorlagen.find((vorlage) => vorlage.typ === getVorlagenTyp(gewaehlt))}
              canEdit={canEdit}
              saving={saving}
              onStatus={(status) => speichereMonat(gewaehlt.id, auswahl.monat, { status })}
              onBemerkung={(bemerkung) => speichereMonat(gewaehlt.id, auswahl.monat, { bemerkung })}
              onCreate={erstelleEinsatz}
              onDelete={loescheEinsatz}
              onVorlage={speichereVorlage}
              onExport={(typ, optionen) => exportiereNachweis(typ, gewaehlt, auswahl.monat, optionen)}
            />
          </>
        )}

        {!loading && !error && !gewaehlt && standorte.length === 0 && (
          <p className="admin-muted">
            Noch keine Standorte vorhanden.{canEdit ? " Lege einen Standort an oder importiere die Standortliste als JSON-Datei." : ""}
          </p>
        )}

        {!loading && !error && !gewaehlt && standorte.length > 0 && (
          <div className="admin-table-scroll">
            <table className="admin-table wd-matrix">
              <thead>
                <tr>
                  <th scope="col">Standort</th>
                  {saisonMonate.map((monat) => <th scope="col" key={monat}>{formatMonat(monat)}</th>)}
                  <th scope="col">Fortschritt</th>
                </tr>
              </thead>
              <tbody>
                {standorte.map((standort) => (
                  <tr key={standort.id} className={standort.inaktiv ? "wd-inaktiv" : undefined}>
                    <th scope="row">
                      <span className="wd-standort-name">{standort.nr} · {standort.name}{standort.inaktiv ? " (inaktiv)" : ""}</span>
                      <span className="wd-standort-info">{standort.ausgefuehrtVon}</span>
                      <span className="wd-standort-info">{standort.abrechnungsweg}</span>
                    </th>
                    {saisonMonate.map((monat) => {
                      const abrechnung = berechneMonat(standort, daten.einsaetze, monat);
                      const bezeichnung = `${standort.nr} ${standort.name}, ${formatMonat(monat, "long")}`;
                      return (
                        <td key={monat}>
                          <StatusSelect
                            status={getStatus(standort.id, monat)}
                            label={`Status ${bezeichnung}`}
                            disabled={!canEdit || saving}
                            onChange={(status) => speichereMonat(standort.id, monat, { status })}
                          />
                          <button
                            type="button"
                            className="wd-zelle-button"
                            aria-label={`Einsätze öffnen: ${bezeichnung}`}
                            onClick={() => setAuswahl({ standort: standort.id, monat })}
                          >
                            <span>{abrechnung.anzahl} {abrechnung.anzahl === 1 ? "Einsatz" : "Einsätze"}</span>
                            {abrechnung.erloesSumme > 0 && <strong>{formatEuro(abrechnung.erloesSumme)}{abrechnung.vollstaendig ? "" : " *"}</strong>}
                          </button>
                        </td>
                      );
                    })}
                    <td className="wd-fortschritt">{berechneFortschritt(saisonMonate.map((monat) => getStatus(standort.id, monat)))} %</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Erledigt je Monat</th>
                  {saisonMonate.map((monat) => <td key={monat}>{berechneFortschritt(standorte.map((s) => getStatus(s.id, monat)))} %</td>)}
                  <td className="wd-fortschritt">{berechneFortschritt(standorte.flatMap((s) => saisonMonate.map((monat) => getStatus(s.id, monat))))} %</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {!loading && !error && !gewaehlt && alleStandorte.length > 0 && (
          <div className="wd-fuss admin-muted">
            <span>Beträge netto an den Kunden. * = nicht alle Positionen haben einen Preis.</span>
            {alleStandorte.some((standort) => standort.inaktiv) && (
              <label className="wd-check">
                <input type="checkbox" checked={inaktiveZeigen} onChange={(e) => setInaktiveZeigen(e.target.checked)} />
                <span>Inaktive Standorte anzeigen</span>
              </label>
            )}
          </div>
        )}
      </div>
      {dialog && canEdit && (
        <StandortDialog
          standort={dialog.standort}
          vorhandeneNummern={daten.standorte.filter((s) => s.id !== dialog.standort?.id).map((s) => s.nr)}
          onSave={speichereStandort}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
