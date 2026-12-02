import React, { useState } from "react";
import { LK_SIKA_TAUSCH_ACTION } from "./projectTemplate.mjs";
import { parseMastNumbers } from "./mastSync.mjs";

export const LEUCHTEN_DATA = {
  "Trilux Cuvia 40": 2600,
  "Trilux Cuvia 60": 2600,
  "Trilux 9821": 2600,
  "Trilux 9701": 4600
};

export default function MastBatchForm({ initialNumbers = "", onAdd, autoFocus = false }) {
  const [numbers, setNumbers] = useState(initialNumbers);
  const [aktion, setAktion] = useState("Tausch");
  const [mastTypAlt, setMastTypAlt] = useState("Gerade");
  const [lphAlt, setLphAlt] = useState("4,5");
  const [mastTypNeu, setMastTypNeu] = useState("Gerade");
  const [lphNeu, setLphNeu] = useState("6");
  const [leuchte, setLeuchte] = useState("");
  const [customLeuchte, setCustomLeuchte] = useState("");
  const [lumen, setLumen] = useState("2600");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const hasAlt = aktion === "Tausch" || aktion === "Demontage";
  const hasNeu = aktion === "Tausch" || aktion === "Montage" || aktion === LK_SIKA_TAUSCH_ACTION;
  const hasNewMast = aktion === "Tausch" || aktion === "Montage";

  const submit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    let mastNumbers;
    try {
      mastNumbers = parseMastNumbers(numbers);
    } catch (parseError) {
      setError(parseError.message);
      return;
    }
    const selectedLeuchte = leuchte === "CUSTOM" ? customLeuchte.trim() : leuchte;
    if (hasNeu && !selectedLeuchte) {
      setError("Bitte Leuchte auswählen!");
      return;
    }
    setError("");
    const neueMasten = mastNumbers.map((number) => ({
      id: crypto.randomUUID(),
      mastLabel: `Mast ${number}`,
      aktion,
      mastTypAlt: hasAlt ? mastTypAlt : "",
      lphAlt: hasAlt ? lphAlt : "",
      mastTypNeu: hasNewMast ? mastTypNeu : "",
      lphNeu: hasNewMast ? lphNeu : "",
      leuchten: hasNeu ? [{ typ: selectedLeuchte, lumen }] : []
    }));
    setSubmitting(true);
    try {
      if (await onAdd(neueMasten)) setNumbers("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="batch-bar jsx-style-c7cc6121bb" onSubmit={submit}>
      <label className="field-group">
        <span className="field-label jsx-style-c38c2c413d">Mast Nr. (z.B. 1, 2, 5-8)</span>
        <input type="text" placeholder="1, 2, 5-8" className="mast-input-base jsx-style-9c4ffdcd37" value={numbers} onChange={(event) => setNumbers(event.target.value)} autoFocus={autoFocus} />
      </label>
      <label className="field-group">
        <span className="field-label jsx-style-c38c2c413d">Aktion</span>
        <select className="mast-input-base jsx-style-a7fd078f69" value={aktion} onChange={(event) => setAktion(event.target.value)}>
          <option value="Tausch">Tausch</option>
          <option value="Montage">Montage</option>
          <option value="Demontage">Demontage</option>
          <option value={LK_SIKA_TAUSCH_ACTION}>{LK_SIKA_TAUSCH_ACTION}</option>
        </select>
      </label>
      {hasAlt && (
        <div className="jsx-style-f58a09f497">
          <label className="field-group">
            <span className="field-label jsx-style-5347e5807e">Mast Art Alt</span>
            <select className="mast-input-base jsx-style-fccc6ec716" value={mastTypAlt} onChange={(event) => setMastTypAlt(event.target.value)}>
              <option value="Gerade">Gerade</option><option value="Gebogen">Gebogen</option>
            </select>
          </label>
          <label className="field-group">
            <span className="field-label jsx-style-5347e5807e">LPH Alt</span>
            <input className="mast-input-base jsx-style-10af4b774b" value={lphAlt} onChange={(event) => setLphAlt(event.target.value)} />
          </label>
        </div>
      )}
      {hasNeu && (
        <div className="jsx-style-636aff0c26">
          {hasNewMast && (
            <label className="field-group">
              <span className="field-label jsx-style-b40384491d">Mast Art Neu</span>
              <select className="mast-input-base jsx-style-fccc6ec716" value={mastTypNeu} onChange={(event) => setMastTypNeu(event.target.value)}>
                <option value="Gerade">Gerade</option><option value="Gebogen">Gebogen</option>
              </select>
            </label>
          )}
          <div className="field-group jsx-style-dd2eaf0167">
            <label className="field-group">
              <span className="field-label jsx-style-b40384491d">Leuchte *</span>
              <select className="mast-input-base jsx-style-7d98474860" value={leuchte} onChange={(event) => {
                const value = event.target.value;
                setLeuchte(value);
                if (value === "CUSTOM") setLumen("");
                else if (LEUCHTEN_DATA[value]) setLumen(String(LEUCHTEN_DATA[value]));
              }}>
                <option value="">Wählen...</option>
                {Object.keys(LEUCHTEN_DATA).map((value) => <option key={value} value={value}>{value}</option>)}
                <option value="CUSTOM" className="jsx-style-22f7267e1e">— Sonstiges (Freitext) —</option>
              </select>
            </label>
            {leuchte === "CUSTOM" && <input type="text" aria-label="Eigene Leuchte" placeholder="Eigene Leuchte..." className="mast-input-base jsx-style-7d98474860" value={customLeuchte} onChange={(event) => setCustomLeuchte(event.target.value)} />}
          </div>
          {hasNewMast && (
            <label className="field-group">
              <span className="field-label jsx-style-b40384491d">LPH Neu</span>
              <input className="mast-input-base jsx-style-10af4b774b" value={lphNeu} onChange={(event) => setLphNeu(event.target.value)} />
            </label>
          )}
          <label className="field-group">
            <span className="field-label jsx-style-b40384491d">Lumen</span>
            <input type="number" className="mast-input-base jsx-style-a774bc6da1" value={lumen} onChange={(event) => setLumen(event.target.value)} />
          </label>
        </div>
      )}
      {error && <div className="mast-batch-error" role="alert">{error}</div>}
      <button type="submit" className="jsx-style-66706459a6" disabled={submitting}>+ Hinzufügen</button>
    </form>
  );
}
