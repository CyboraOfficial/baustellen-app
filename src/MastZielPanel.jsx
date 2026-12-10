import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pb } from "./pocketbase";
import {
  BUNDESLAENDER,
  DEFAULT_BUNDESLAND,
  MAST_ZIEL_SETTINGS_KEY,
  berechneMastZiel,
  getZielFuerJahr,
  ladeFeiertage,
  normalizeMastZielSettings,
  zaehleGestellteMastenJeMonat
} from "./mastZiel.mjs";
import "./MastZielPanel.css";

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const heuteIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const formatZahl = (value, stellen = 1) =>
  Number(value || 0).toLocaleString("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: stellen });

const formatDifferenz = (value) => `${value > 0 ? "+" : ""}${formatZahl(value)}`;

const toneFor = (value) => (value > 0 ? "positive" : value < 0 ? "negative" : "neutral");

const isNotFound = (error) => error?.status === 404;

async function ladeMastZielRecord() {
  try {
    const record = await pb
      .collection("app_settings")
      .getFirstListItem(pb.filter("key = {:key}", { key: MAST_ZIEL_SETTINGS_KEY }), { requestKey: null });
    return { record, settings: normalizeMastZielSettings(record.data) };
  } catch (error) {
    if (isNotFound(error)) return { record: null, settings: normalizeMastZielSettings(null) };
    throw error;
  }
}

function useMastZielSettings() {
  const [state, setState] = useState({ loading: true, error: "", record: null, settings: normalizeMastZielSettings(null) });

  useEffect(() => {
    let active = true;
    ladeMastZielRecord()
      .then(({ record, settings }) => {
        if (active) setState({ loading: false, error: "", record, settings });
      })
      .catch(() => {
        if (active) setState((prev) => ({ ...prev, loading: false, error: "Masten-Ziel konnte nicht geladen werden." }));
      });
    return () => { active = false; };
  }, []);

  return [state, setState];
}

function MastZielForm({ readOnly = false }) {
  const [state, setState] = useMastZielSettings();
  const aktuellesJahr = new Date().getFullYear();
  const [jahr, setJahr] = useState(String(aktuellesJahr));
  const [ziel, setZiel] = useState("");
  const [saving, setSaving] = useState(false);
  const [meldung, setMeldung] = useState({ text: "", fehler: false });

  const { settings, loading, error, record } = state;
  const eintraege = Object.entries(settings.ziele).sort(([a], [b]) => Number(b) - Number(a));

  useEffect(() => {
    const vorhanden = settings.ziele[jahr];
    setZiel(vorhanden ? String(vorhanden) : "");
  }, [jahr, settings.ziele]);

  const speichern = async (nextSettings) => {
    if (readOnly || saving) return;
    setSaving(true);
    setMeldung({ text: "", fehler: false });
    const data = normalizeMastZielSettings(nextSettings);
    try {
      const collection = pb.collection("app_settings");
      const saved = record
        ? await collection.update(record.id, { data })
        : await collection.create({ key: MAST_ZIEL_SETTINGS_KEY, data });
      setState({ loading: false, error: "", record: saved, settings: normalizeMastZielSettings(saved.data) });
      setMeldung({ text: "Masten-Ziel gespeichert.", fehler: false });
    } catch {
      setMeldung({ text: "Speichern fehlgeschlagen.", fehler: true });
    } finally {
      setSaving(false);
    }
  };

  const jahrZahl = Number(jahr);
  const zielZahl = Math.round(Number(ziel));
  const eingabeGueltig = Number.isInteger(jahrZahl) && jahrZahl >= 2000 && jahrZahl <= 2100 && Number.isFinite(zielZahl) && zielZahl > 0;

  return (
    <div className="mast-ziel-admin">
      <p className="admin-muted mast-ziel-hinweis">
        Ziel je Jahr für gestellte Masten (Montage und Tausch). Ohne eigenes Ziel gilt das letzte frühere Jahresziel.
      </p>
      {error && <div className="admin-error">{error}</div>}
      {meldung.text && <div className={meldung.fehler ? "admin-error" : "mast-ziel-erfolg"}>{meldung.text}</div>}

      <div className="mast-ziel-admin-form">
        <label className="mast-ziel-feld">
          <span>Bundesland (Feiertage)</span>
          <select
            className="admin-input"
            value={settings.bundesland}
            disabled={loading || saving || readOnly}
            onChange={(e) => speichern({ ...settings, bundesland: e.target.value })}
          >
            {BUNDESLAENDER.map((land) => (
              <option key={land.code} value={land.code}>{land.label}</option>
            ))}
          </select>
        </label>
        <label className="mast-ziel-feld">
          <span>Jahr</span>
          <input
            className="admin-input"
            type="number"
            min="2000"
            max="2100"
            value={jahr}
            disabled={loading || saving || readOnly}
            onChange={(e) => setJahr(e.target.value)}
          />
        </label>
        <label className="mast-ziel-feld">
          <span>Ziel (Masten)</span>
          <input
            className="admin-input"
            type="number"
            min="1"
            value={ziel}
            placeholder={String(getZielFuerJahr(settings.ziele, jahrZahl) || "")}
            disabled={loading || saving || readOnly}
            onChange={(e) => setZiel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && eingabeGueltig) speichern({ ...settings, ziele: { ...settings.ziele, [jahrZahl]: zielZahl } });
            }}
          />
        </label>
        <button
          type="button"
          className="admin-button admin-button-primary"
          disabled={!eingabeGueltig || loading || saving || readOnly}
          onClick={() => speichern({ ...settings, ziele: { ...settings.ziele, [jahrZahl]: zielZahl } })}
        >
          Speichern
        </button>
      </div>

      {eintraege.length > 0 && (
        <ul className="mast-ziel-liste">
          {eintraege.map(([j, wert]) => (
            <li key={j}>
              <span><strong>{j}</strong>: {formatZahl(wert, 0)} Masten</span>
              <button
                type="button"
                className="admin-icon-button"
                title={`Ziel ${j} entfernen`}
                aria-label={`Ziel ${j} entfernen`}
                disabled={saving || readOnly}
                onClick={() => {
                  const rest = { ...settings.ziele };
                  delete rest[j];
                  speichern({ ...settings, ziele: rest });
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Button für die Admin-Leiste, öffnet das Masten-Ziel als Popup (wie „Truppen verwalten“).
export function MastZielButton({ readOnly = false }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="admin-button admin-button-primary admin-create-trigger"
        onClick={() => setOpen(true)}
      >
        Masten-Ziel
      </button>
      {open && createPortal(
        <div
          className="admin-security-overlay admin-create-overlay"
          role="presentation"
          onMouseDown={close}
          onClick={(event) => event.stopPropagation()}
        >
          <section
            className="admin-security-dialog mast-ziel-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mast-ziel-dialog-title"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                close();
              }
            }}
          >
            <div className="admin-security-header">
              <h3 id="mast-ziel-dialog-title">Masten-Ziel</h3>
              <button type="button" className="admin-security-close" aria-label="Popup schließen" onClick={close} autoFocus>
                ×
              </button>
            </div>
            <MastZielForm readOnly={readOnly} />
          </section>
        </div>,
        document.body
      )}
    </>
  );
}

export function MastZielAuswertung({ rows }) {
  const [state] = useMastZielSettings();
  const aktuellesJahr = new Date().getFullYear();
  const [jahr, setJahr] = useState(aktuellesJahr);
  const [feiertage, setFeiertage] = useState({ loading: true, liste: [], quelle: "" });
  const bundesland = state.settings.bundesland || DEFAULT_BUNDESLAND;

  useEffect(() => {
    let active = true;
    setFeiertage((prev) => ({ ...prev, loading: true }));
    ladeFeiertage(jahr, bundesland).then(({ feiertage: liste, quelle }) => {
      if (active) setFeiertage({ loading: false, liste, quelle });
    });
    return () => { active = false; };
  }, [jahr, bundesland]);

  const jahre = useMemo(() => {
    const set = new Set([aktuellesJahr - 2, aktuellesJahr - 1, aktuellesJahr, aktuellesJahr + 1]);
    Object.keys(state.settings.ziele).forEach((j) => set.add(Number(j)));
    return Array.from(set).sort((a, b) => b - a);
  }, [aktuellesJahr, state.settings.ziele]);

  const ziel = getZielFuerJahr(state.settings.ziele, jahr);
  const ergebnis = useMemo(
    () => berechneMastZiel({
      jahr,
      ziel,
      feiertage: feiertage.liste,
      gestelltJeMonat: zaehleGestellteMastenJeMonat(rows, jahr),
      heute: heuteIso()
    }),
    [jahr, ziel, feiertage.liste, rows]
  );

  const kacheln = [
    { label: `Ziel ${jahr}`, wert: formatZahl(ergebnis.ziel, 0) },
    { label: "Gestellt", wert: formatZahl(ergebnis.gestellt, 0) },
    { label: "Soll bis heute", wert: formatZahl(ergebnis.sollBisHeute) },
    {
      label: ergebnis.differenz < 0 ? "Im Verzug" : "Vorsprung",
      wert: formatDifferenz(ergebnis.differenz),
      tone: toneFor(ergebnis.differenz)
    },
    { label: "Noch zu stellen", wert: formatZahl(ergebnis.nochZuStellen, 0) },
    { label: "Soll pro Arbeitstag", wert: formatZahl(ergebnis.sollProTag, 2) },
    {
      label: "Nötig pro Tag bis Jahresende",
      wert: ergebnis.proTagNoetig === null ? "–" : formatZahl(ergebnis.proTagNoetig, 2),
      tone: ergebnis.proTagNoetig !== null && ergebnis.proTagNoetig > ergebnis.sollProTag ? "negative" : undefined
    },
    { label: "Arbeitstage gesamt / verbleibend", wert: `${ergebnis.arbeitstageGesamt} / ${ergebnis.arbeitstageVerbleibend}` }
  ];

  return (
    <div className="mast-ziel-auswertung">
      <div className="mast-ziel-kopf">
        <h4 className="mast-ziel-titel">Masten-Ziel</h4>
        <label className="mast-ziel-jahr">
          <span>Jahr</span>
          <select value={jahr} onChange={(e) => setJahr(Number(e.target.value))}>
            {jahre.map((j) => <option key={j} value={j}>{j}</option>)}
          </select>
        </label>
      </div>
      <div className="nachkalk-monthly-diff-legend">
        Gezählt werden neue Masten aus Montage und Tausch (ohne LK-/SiKa-Tausch) aus Baustellen mit Nachkalkulation,
        zugeordnet nach Proforma- bzw. Erstellungsdatum. Typ- und Datumsfilter werden ignoriert.
        {" "}Arbeitstage: Mo–Fr ohne Feiertage ({BUNDESLAENDER.find((l) => l.code === bundesland)?.label || bundesland},
        {" "}{feiertage.loading ? "lädt…" : feiertage.quelle === "internet" ? "Feiertage aus dem Internet" : "Feiertage lokal berechnet"}).
      </div>

      {state.error && <div className="mast-ziel-fehler">{state.error}</div>}
      {!state.loading && !ziel && (
        <div className="mast-ziel-leer">Für {jahr} ist kein Masten-Ziel hinterlegt. Ein Admin kann es unter „Admin“ → „Masten-Ziel“ einstellen.</div>
      )}

      <div className="mast-ziel-kacheln">
        {kacheln.map((kachel) => (
          <div className="mast-ziel-kachel" key={kachel.label}>
            <div className="mast-ziel-kachel-label">{kachel.label}</div>
            <strong className={`mast-ziel-kachel-wert ${kachel.tone || ""}`}>{kachel.wert}</strong>
          </div>
        ))}
      </div>

      <div className="mast-ziel-tabelle-wrap">
        <table className="mast-ziel-tabelle">
          <thead>
            <tr>
              <th scope="col">Monat</th>
              <th scope="col">Arbeitstage</th>
              <th scope="col">Soll</th>
              <th scope="col">Ist</th>
              <th scope="col">Differenz</th>
              <th scope="col">Soll kum.</th>
              <th scope="col">Ist kum.</th>
              <th scope="col">Differenz kum.</th>
            </tr>
          </thead>
          <tbody>
            {ergebnis.monate.map((m) => (
              <tr key={m.monat}>
                <th scope="row">{MONATE[m.monat - 1]}</th>
                <td>{m.arbeitstage}</td>
                <td>{formatZahl(m.soll)}</td>
                <td>{m.ist}</td>
                <td className={`nachkalk-monthly-diff-value ${toneFor(m.differenz)}`}>{formatDifferenz(m.differenz)}</td>
                <td>{formatZahl(m.sollKumuliert)}</td>
                <td>{m.istKumuliert}</td>
                <td className={`nachkalk-monthly-diff-value ${toneFor(m.differenzKumuliert)}`}>{formatDifferenz(m.differenzKumuliert)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
