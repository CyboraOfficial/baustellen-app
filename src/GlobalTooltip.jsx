import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./GlobalTooltip.css";

const CONTROL_SELECTOR = [
  "button",
  "a[href]",
  "select",
  "input:not([type='hidden'])",
  "textarea",
  "summary",
  "[role='button']",
  "[role='combobox']",
  "[role='tab']",
  "[role='menuitem']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='switch']",
  "[aria-haspopup]"
].join(",");

const TOOLTIP_ID = "app-global-tooltip";
const TOOLTIP_DELAY = 600;
const MAX_TOOLTIP_LENGTH = 100;
const ACTION_DESCRIPTIONS = new Map([
  ["Admin", "Öffnet die Benutzer-, Rollen- und Truppenverwaltung."],
  ["Abbrechen", "Bricht den aktuellen Vorgang ab."],
  ["Benutzer anlegen", "Öffnet das Formular zum Anlegen eines Benutzerkontos."],
  ["Benachrichtigungen", "Öffnet die Liste der Benachrichtigungen."],
  ["Bauzeitenplan", "Öffnet den Bauzeitenplan mit der Truppen- und Terminplanung."],
  ["Changelog anzeigen", "Öffnet die Versionshinweise zu den App-Änderungen."],
  ["Dark Mode", "Schaltet das dunkle Erscheinungsbild ein oder aus."],
  ["Datei-Ordner", "Wählt den Dateiordner für diesen Upload aus."],
  ["Dateiordner verwalten", "Öffnet die Verwaltung der Dateiordner und ihrer Berechtigungen."],
  ["Details anzeigen", "Öffnet die Detailansicht zu diesem Eintrag."],
  ["Einstellungen", "Öffnet die Anwendungseinstellungen."],
  ["Freigeben", "Gibt das Benutzerkonto frei und ermöglicht die Anmeldung."],
  ["Heute", "Springt zum heutigen Datum."],
  ["Logout", "Meldet Sie von der Anwendung ab."],
  ["Nachkalkulation", "Öffnet die Nachkalkulation und ihre Auswertungen."],
  ["Neue Baustelle", "Öffnet das Formular zum Anlegen einer Baustelle."],
  ["+ Neue Baustelle", "Öffnet das Formular zum Anlegen einer Baustelle."],
  ["Ordner anlegen", "Legt einen Dateiordner mit den ausgewählten Einstellungen an."],
  ["Rolle anlegen", "Erstellt eine neue Rolle."],
  ["Rollen verwalten", "Öffnet die Verwaltung von Rollen und Sicherheitsstufen."],
  ["Suchen...", "Filtert die Baustellenliste nach dem eingegebenen Suchtext."],
  ["← Zurück", "Kehrt zur vorherigen Ansicht zurück."],
  ["Ordner auswählen", "Öffnet die Ordnerauswahl für den Download-Speicherort."],
  ["SATELLIT", "Wechselt zur Satellitenansicht der Karte."],
  ["100 %", "Setzt die Dateivorschau auf die Originalgröße zurück."],
  ["Verkleinern", "Verkleinert die Dateivorschau."],
  ["Vergrößern", "Vergrößert die Dateivorschau."],
  ["Zoom zurücksetzen", "Setzt die Dateivorschau auf die Originalgröße zurück."],
  ["Vorherige Datei", "Zeigt die vorherige Datei in der Vorschau."],
  ["Nächste Datei", "Zeigt die nächste Datei in der Vorschau."],
  ["Breitenmodus schließen", "Beendet die breite Dateivorschau."],
  ["Breitenmodus öffnen", "Erweitert die Dateivorschau auf die verfügbare Breite."],
  ["Vorschau schließen", "Schließt die Dateivorschau."],
  ["← Zurück zur E-Mail", "Schließt die Dateivorschau und kehrt zur E-Mail zurück."],
  ["Suche leeren", "Entfernt den Suchtext und setzt den Suchfilter zurück."],
  ["Schließen", "Schließt das geöffnete Fenster oder den Bereich."],
  ["Speichern", "Speichert die vorgenommenen Änderungen."],
  ["Truppe anlegen", "Legt eine neue Truppe an."],
  ["Tage vergrößern", "Vergrößert den dargestellten Zeitraum und zeigt mehr Tage."],
  ["Tage verkleinern", "Verkleinert den dargestellten Zeitraum und zeigt weniger Tage."],
  ["Truppen verwalten", "Öffnet die Verwaltung der Truppen und ihrer Reihenfolge."],
  ["Zurück", "Zeigt den vorherigen Zeitraum."],
  ["Weiter", "Zeigt den nächsten Zeitraum."],
  ["Auf Breite skalieren", "Passt die Vorschau an die verfügbare Breite an."],
  ["Auf Höhe skalieren", "Passt die Vorschau an die verfügbare Höhe an."],
  ["Datei herunterladen", "Lädt die ausgewählte Datei herunter."],
  ["Datei in neuem Fenster öffnen", "Öffnet die Datei in einem neuen Fenster."],
  ["Datei löschen", "Löscht die ausgewählte Datei."],
  ["Dateinamen speichern", "Speichert den geänderten Dateinamen."],
  ["Umbenennen abbrechen", "Verwirft die Änderung des Dateinamens."],
  ["Baustelle öffnen", "Öffnet die zugehörige Baustelle."]
]);

function shorten(text) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= MAX_TOOLTIP_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_TOOLTIP_LENGTH - 1).trimEnd()}…`;
}

function describeDropdown(label, selectedOption) {
  const selectionMatch = label.match(/^(.*?)\s+(?:auswählen|auswahl)\s*(?::\s*(.*))?$/i);
  const labeledValueMatch = selectionMatch ? null : label.match(/^(.*?)\s*:\s*(.+)$/);
  const subject = selectionMatch?.[1] || labeledValueMatch?.[1] || label;
  const currentValue = selectedOption || selectionMatch?.[2] || labeledValueMatch?.[2];
  return currentValue
    ? `Ändert die Auswahl für ${subject}. Aktuell: ${currentValue}.`
    : `Öffnet die Auswahl für ${subject}.`;
}

function describeControl(control, label) {
  const normalizedLabel = shorten(label);
  if (!normalizedLabel) return "";
  const exactDescription = ACTION_DESCRIPTIONS.get(normalizedLabel);
  if (exactDescription) return exactDescription;
  if (/[.!?]$/.test(normalizedLabel)) return normalizedLabel;

  if (control.matches("select, [role='combobox']")) {
    const selectedOption = control.selectedOptions?.[0]?.textContent?.trim();
    return describeDropdown(normalizedLabel, selectedOption);
  }

  if (control.matches("[role='tab']")) {
    return `Wechselt zum Bereich „${normalizedLabel}“.`;
  }

  if (control.matches("input[type='checkbox'], input[type='radio'], [role='checkbox'], [role='radio'], [role='switch']")) {
    return `Schaltet „${normalizedLabel}“ ein oder aus.`;
  }

  if (control.matches("input, textarea")) {
    return `Gibt „${normalizedLabel}“ ein.`;
  }

  if (/\bauswählen\b|\bauswahl\b/i.test(normalizedLabel)) {
    return describeDropdown(normalizedLabel);
  }

  if (/\bsperren\b/i.test(normalizedLabel)) {
    return "Sperrt den Benutzer und entzieht den Zugriff.";
  }
  if (/\bfreigeben\b/i.test(normalizedLabel)) {
    return "Gibt das Benutzerkonto frei und ermöglicht die Anmeldung.";
  }
  if (/\blöschen\b/i.test(normalizedLabel)) {
    const subject = normalizedLabel.replace(/\s+l(?:ö|oe)schen\b/i, "").trim();
    return subject ? `Löscht ${subject}.` : "Löscht den ausgewählten Eintrag.";
  }
  if (/\bentfernen\b/i.test(normalizedLabel)) {
    const subject = normalizedLabel.replace(/\s+entfernen\b/i, "").trim();
    return subject ? `Entfernt ${subject}.` : "Entfernt den ausgewählten Eintrag.";
  }
  if (/\b(hinzufügen|anlegen|erstellen)\b/i.test(normalizedLabel)) {
    const match = normalizedLabel.match(/^(.*?)\s+(hinzufügen|anlegen|erstellen)\b/i);
    if (match) {
      const verb = match[2].toLowerCase();
      const subject = match[1].trim();
      if (verb === "hinzufügen") return `Fügt ${subject} hinzu.`;
      return `Legt ${subject} an.`;
    }
  }
  if (/\bspeichern\b/i.test(normalizedLabel)) {
    return "Speichert die vorgenommenen Änderungen.";
  }
  if (/\b(abbrechen|verwerfen)\b/i.test(normalizedLabel)) {
    return "Bricht den aktuellen Vorgang ab.";
  }
  if (/\bschließen\b/i.test(normalizedLabel)) {
    return "Schließt das geöffnete Fenster oder den Bereich.";
  }
  if (/\b(öffnen|anzeigen|ansehen)\b/i.test(normalizedLabel)) {
    return `Öffnet „${normalizedLabel.replace(/\s+(öffnen|anzeigen|ansehen)\b/i, "").trim()}“.`;
  }
  if (/\bnach oben\b|\bnach unten\b/i.test(normalizedLabel)) {
    const direction = /\bnach oben\b/i.test(normalizedLabel) ? "nach oben" : "nach unten";
    const subject = normalizedLabel.replace(/\s+(?:eine Stufe )?nach (oben|unten)(?: verschieben)?\b/i, "").trim();
    return subject
      ? `Verschiebt „${subject}“ ${direction}.`
      : `Verschiebt den Eintrag ${direction}.`;
  }
  if (normalizedLabel === "+") return "Fügt einen Eintrag hinzu.";
  if (normalizedLabel === "−" || normalizedLabel === "-") return "Entfernt einen Eintrag.";
  if (/\b(herunterladen|download)\b/i.test(normalizedLabel)) {
    return `Lädt „${normalizedLabel.replace(/\s+(herunterladen|download)\b/i, "").trim()}“ herunter.`;
  }
  if (/\b(exportieren|export)\b/i.test(normalizedLabel)) {
    return `Exportiert „${normalizedLabel.replace(/\s+(exportieren|export)\b/i, "").trim()}“.`;
  }
  if (/\b(nach oben|nach unten verschieben)\b/i.test(normalizedLabel)) {
    return `Ändert die Reihenfolge: ${normalizedLabel}.`;
  }

  return control.matches("a[href]")
    ? `Öffnet „${normalizedLabel}“.`
    : `Führt die Aktion „${normalizedLabel}“ aus.`;
}

function getAssociatedLabel(control) {
  const labels = Array.from(control.labels || []);
  if (labels.length) {
    return shorten(labels.map((label) => label.innerText || label.textContent || "").join(" "));
  }

  const parentLabel = control.closest("label");
  return parentLabel ? shorten(parentLabel.innerText || parentLabel.textContent || "") : "";
}

function getTableColumnLabel(control) {
  const cell = control.closest("td, th");
  const row = cell?.parentElement;
  const table = cell?.closest("table");
  if (!cell || !row || !table) return "";

  const columnIndex = Array.from(row.children).indexOf(cell);
  const heading = table.querySelectorAll("thead th")[columnIndex];
  return heading ? shorten(heading.innerText || heading.textContent || "") : "";
}

function getTooltipText(control) {
  const currentTooltip = control.getAttribute("data-tooltip");
  const title = control.getAttribute("title");
  if (title) {
    if (!currentTooltip) control.setAttribute("data-tooltip", title);
    control.removeAttribute("title");
  }

  const explicitTooltip = currentTooltip || title;
  if (explicitTooltip) return describeControl(control, explicitTooltip);

  const ariaLabel = control.getAttribute("aria-label");
  if (ariaLabel) return describeControl(control, ariaLabel);

  const labelledBy = control.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || "")
      .filter(Boolean)
      .join(" ");
    if (text) return describeControl(control, text);
  }

  if (control.matches(".sidebar-toggle")) {
    return control.textContent.trim() === "◀"
      ? "Blendet die Seitenleiste aus."
      : "Öffnet die Seitenleiste.";
  }

  if (control.matches(".filter-multi-toggle")) {
    const filter = control.closest(".filter-multi");
    const filterName = filter?.querySelector(".filter-multi-label")?.textContent?.trim();
    const currentSelection = control.querySelector(".filter-multi-toggle-text")?.textContent?.trim();
    return filterName
      ? `Öffnet den Filter „${filterName}“. Aktuelle Auswahl: ${currentSelection || "Alle"}.`
      : "Öffnet die Filterauswahl.";
  }

  if (control.closest(".leaflet-control-zoom")) {
    return control.textContent.trim() === "+"
      ? "Vergrößert die Kartenansicht."
      : "Verkleinert die Kartenansicht.";
  }

  const label = getAssociatedLabel(control);
  if (control.matches("select, [role='combobox']")) {
    const columnLabel = getTableColumnLabel(control);
    const selectedOption = control.selectedOptions?.[0]?.textContent?.trim();
    const contextLabel = label || columnLabel;
    if (contextLabel) return describeDropdown(contextLabel, selectedOption);
    return describeDropdown(control, selectedOption || "Option auswählen");
  }
  if (label) return describeControl(control, label);

  const placeholder = control.getAttribute("placeholder");
  if (placeholder) return describeControl(control, placeholder);

  const text = control.innerText || control.textContent || "";
  if (text.trim()) return describeControl(control, text);
  return "";
}

function addTooltipDescription(control) {
  const descriptions = new Set(
    (control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)
  );
  descriptions.add(TOOLTIP_ID);
  control.setAttribute("aria-describedby", [...descriptions].join(" "));
}

function removeTooltipDescription(control) {
  const descriptions = (control.getAttribute("aria-describedby") || "")
    .split(/\s+/)
    .filter((id) => id && id !== TOOLTIP_ID);
  if (descriptions.length) {
    control.setAttribute("aria-describedby", descriptions.join(" "));
  } else {
    control.removeAttribute("aria-describedby");
  }
}

function findControl(target) {
  if (!(target instanceof Element)) return null;
  const control = target.closest(CONTROL_SELECTOR);
  if (control) return control;

  const label = target.closest("label");
  return label?.querySelector(CONTROL_SELECTOR) || null;
}

export default function GlobalTooltip() {
  const [tooltip, setTooltip] = useState(null);
  const [position, setPosition] = useState(null);
  const tooltipRef = useRef(null);

  useEffect(() => {
    let activePointer = null;
    let activeFocus = null;
    let currentControl = null;
    let showTimer = null;

    const hide = () => {
      if (currentControl) removeTooltipDescription(currentControl);
      currentControl = null;
      setTooltip(null);
      setPosition(null);
    };

    const show = (control) => {
      if (!control?.isConnected) {
        hide();
        return;
      }

      const text = getTooltipText(control);
      if (!text) {
        hide();
        return;
      }

      if (currentControl !== control) {
        if (currentControl) removeTooltipDescription(currentControl);
        currentControl = control;
        addTooltipDescription(control);
      }

      setPosition(null);
      setTooltip({ control, text });
    };

    const scheduleShow = (control) => {
      window.clearTimeout(showTimer);
      showTimer = window.setTimeout(() => show(control), TOOLTIP_DELAY);
    };

    const onPointerOver = (event) => {
      if (event.pointerType === "touch") return;
      const control = findControl(event.target);
      if (!control || control === findControl(event.relatedTarget)) return;
      activePointer = control;
      scheduleShow(control);
    };

    const onPointerOut = (event) => {
      const control = findControl(event.target);
      if (!control || control !== activePointer || control === findControl(event.relatedTarget)) return;
      activePointer = null;
      window.clearTimeout(showTimer);
      if (activeFocus) show(activeFocus);
      else hide();
    };

    const onPointerDown = (event) => {
      if (event.pointerType === "touch") return;
      const control = findControl(event.target);
      if (!control) return;
      activePointer = null;
      window.clearTimeout(showTimer);
      hide();
    };

    const onFocusIn = (event) => {
      const control = findControl(event.target);
      if (!control) return;
      if (!control.matches(":focus-visible")) {
        if (activeFocus === control) activeFocus = null;
        return;
      }
      activeFocus = control;
      window.clearTimeout(showTimer);
      show(control);
    };

    const onFocusOut = (event) => {
      const control = findControl(event.target);
      if (!control || control !== activeFocus || control === findControl(event.relatedTarget)) return;
      activeFocus = null;
      if (activePointer) scheduleShow(activePointer);
      else hide();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);

    return () => {
      window.clearTimeout(showTimer);
      if (currentControl) removeTooltipDescription(currentControl);
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tooltip) return undefined;

    const updatePosition = () => {
      const bubble = tooltipRef.current;
      if (!bubble || !tooltip.control.isConnected) return;

      const controlRect = tooltip.control.getBoundingClientRect();
      const tooltipRect = bubble.getBoundingClientRect();
      const placement = controlRect.top >= tooltipRect.height + 12 ? "top" : "bottom";
      const top = placement === "top"
        ? controlRect.top - tooltipRect.height - 8
        : controlRect.bottom + 8;
      const left = Math.max(
        8,
        Math.min(
          controlRect.left + (controlRect.width - tooltipRect.width) / 2,
          window.innerWidth - tooltipRect.width - 8
        )
      );
      setPosition({ left, top, placement });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [tooltip]);

  if (!tooltip) return null;

  return createPortal(
    <div
      ref={tooltipRef}
      id={TOOLTIP_ID}
      className="app-global-tooltip"
      role="tooltip"
      data-placement={position?.placement || "top"}
      style={{
        left: position?.left ?? -10000,
        top: position?.top ?? -10000,
        visibility: position ? "visible" : "hidden"
      }}
    >
      {tooltip.text}
    </div>,
    document.body
  );
}
