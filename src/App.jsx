import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState, useRef } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import { MapContainer, TileLayer, Marker, Popup, CircleMarker, Rectangle, useMapEvents, ZoomControl } from "react-leaflet";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import "leaflet.heat/dist/leaflet-heat.js";
import { useMap } from "react-leaflet";
import { pb } from './pocketbase'; // Punkt-Schrägstrich bedeutet: im selben Ordner
import imageCompression from 'browser-image-compression';
import { buildProjectTemplate, LK_SIKA_TAUSCH_ACTION } from './projectTemplate.mjs';
import { calculateKabelSummen, addKabelverlegenGrabenPosition, getKabelverlegenMastSuggestion, calculateMuffenMontierenErw } from './aufmassKabel.mjs';
import { addMontageGrabenPositionen } from './aufmassGraben.mjs';
import { SURFACE_OPTIONS, GRABEN_SURFACE_OPTIONS, normalizeSurfaceType, getSurfaceLabel, normalizeGrabenSurfaceType, getMuellerSurfaceCategoryName, normalizeGrabenSurfaces, migrateGrabenSurfaces } from './aufmassOberflaechen.mjs';
import { clearAufmassFields, getAufmassClearedFields, hasAufmassValues } from './aufmassAbhaengigkeiten.mjs';
import { getReminderSettings, isReminderEnabled } from './reminderSettings.mjs';
import {
  aggregateMonthlyNetDifferences,
  aggregateYearlyNetDifferences,
  calculateNetDifferences,
  getReportingPeriodDateRange,
  resolveMonthlyReportingDate
} from './nachkalkulationMonatlich.mjs';
import { countMastActions } from './mastAktionStatistik.mjs';
import { appendLogEntry, compactLog, createLogEntry, diffAufmass, diffMasten, diffProjectFields, formatLogChange, formatLogMore, formatLogTime, PROJECT_FIELD_LABELS, summarizeLogEntry } from './projectLog.mjs';
import { MastZielButton, MastZielAuswertung } from './MastZielPanel';
import { MUELLER_UNASSIGNED_POSITIONS, orderMuellerBillingCategories } from './abrechnungMueller.mjs';
import { HSW_UNASSIGNED_POSITIONS, orderHswBillingCategories } from './abrechnungHsw.mjs';
import MastBatchForm, { LEUCHTEN_DATA } from './MastBatchForm';
import { addAufmassMasten, getMastSortKey, matchAufmassMasten, nextMastNumber, normalizeMastLabels, parseMastLabel, syncSharedMast, updateSharedMast } from './mastSync.mjs';
import ReleaseNotesDialog from './ReleaseNotesDialog';
import WinterdienstModal from './WinterdienstModal';
import GlobalTooltip from './GlobalTooltip';

const FileViewer = lazy(() => import('./FileViewer'));
import UserAdminPanel, { CrewManagementButton, MultiSelect } from './UserAdminPanel';
import {
  LEVEL_DEFS,
  TAB_LEVELS,
  TAB_BOOL_KEYS,
  getAllowedFileSecurityLevels,
  getEffectiveSecurityLevel,
  getFileFolderId,
  getFileSecurityLevel,
  getVisibleProjectFiles,
  parseFileFolders,
  parseFileSecurityLevels
} from './permissions';
import {
  buildOfflineFileUrls,
  clearOfflineData,
  getOfflineStorageUsage,
  isNetworkError,
  loadOfflineSnapshot,
  MB,
  normalizeOfflineStatuses,
  normalizeOfflineStorageMb,
  OFFLINE_MAX_FILE_BYTES,
  resolveProjectFileUrl,
  saveOfflineSnapshot,
  selectOfflineProjects,
  syncOfflineFiles
} from './offlineCache.mjs';
import { getSafeBrowserPreviewType } from './fileBrowserPreview.mjs';

// Offline sind nur lesende Rechte aktiv; Bauzeitenplan und Winterdienst werden nicht offline gespeichert.
const OFFLINE_BLOCKED_PERMISSIONS = new Set([
  ...LEVEL_DEFS.map((def) => def.editKey),
  "bauzeitenplan",
  "winterdienst",
  "createProject",
  "deleteProject",
  "manageUsers"
]);
const canUseOfflineMode = () =>
  typeof window !== "undefined" && !window.electron && /^https?:$/.test(window.location.protocol);

const LOGIN_TIP_INTERVAL_MS = 30000;
const LOGIN_TIPS = [
  "Beim Anmelden kannst du deine E-Mail merken oder eine E-Mail zum Zurücksetzen deines Passworts anfordern.",
  "Die Suche findet Baustellen über Name, Adresse, Westnetznummer und Notizen.",
  "Mit Status- und Typfiltern grenzt du die angezeigten Baustellen ein.",
  "Ein Klick auf eine Kartenmarkierung öffnet die zugehörige Baustelle.",
  "Erlaubte Projektdateien kannst du in der Vorschau ansehen und herunterladen.",
  "Die Glocke zeigt offene Benachrichtigungen; von dort kannst du zum betroffenen Projekt springen.",
  "Wenn für deine Rolle freigeschaltet, zeigt der Bauzeitenplan Termine und Truppenzuordnungen.",
  "Im Aufmaß erfasst du Arbeitspositionen und Mengen für die Baustelle.",
  "Den Dark Mode kannst du in den privaten Einstellungen ein- oder ausschalten.",
  "Dort kannst du Tooltips ein- oder ausschalten; deine Wahl wird mit deinem Benutzerkonto synchronisiert."
];

const enableLeafletHeatWillReadFrequently = () => {
  const HeatLayer = L?.HeatLayer;
  if (!HeatLayer || HeatLayer.__willReadFrequentlyPatched) return;

  const originalInitCanvas = HeatLayer.prototype?._initCanvas;
  if (typeof originalInitCanvas !== 'function') return;

  HeatLayer.prototype._initCanvas = function patchedInitCanvas() {
    originalInitCanvas.call(this);

    try {
      // Ensure the first context creation uses the readback-optimized hint.
      this._canvas?.getContext?.('2d', { willReadFrequently: true });
    } catch (e) {
      // Ignore: fallback behavior remains unchanged.
    }
  };

  HeatLayer.__willReadFrequentlyPatched = true;
};

enableLeafletHeatWillReadFrequently();

L.Map.mergeOptions({ zoomAnimation: true, zoomAnimationThreshold: 10 });
function FlyToPosition({ position }) {
  const map = useMap();

  useEffect(() => {
    if (!position) return;

    map.flyTo([position.lat, position.lng], 17, {
      duration: 1.0,
    });
  }, [position]);

  return null;
}

function MarkerCluster({ projects, openProject, clusterEnabled }) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;

    const markers = clusterEnabled
      ? L.markerClusterGroup({
        maxClusterRadius: 25,
        disableClusteringAtZoom: 15,
        spiderfyOnMaxZoom: false,
        animate: true,
        // WICHTIG: Wir schalten den Standard-Zoom aus, um ihn selbst zu steuern
        zoomToBoundsOnClick: false
      })
      : L.layerGroup();

    if (clusterEnabled) {
      markers.on('clusterclick', (a) => {
        const bounds = a.layer.getBounds();
        map.flyToBounds(bounds, {
          padding: [20, 20],
          duration: 1.0,
          easeLinearity: 0.25
        });
      });
    }

    projects.forEach((p) => {
      if (!p.position) return;

      const marker = L.marker(
        [p.position.lat, p.position.lng],
        { icon: createProjectStatusIcon(p) }
      );

      marker._id = p.id;
      marker.on("click", () => openProject(p));
      markers.addLayer(marker);
    });

    map.addLayer(markers);

    return () => {
      map.removeLayer(markers);
    };
  }, [projects, map, openProject, clusterEnabled]);

  return null;
}

function FitBounds({ projects, enabled, mode }) {
  const map = useMap();

  useEffect(() => {

    // 1. Projekte filtern und sicherstellen, dass es Nummern sind
    const validProjects = projects.filter(p => {
  // Zugriff auf das Unter-Objekt 'position'
  const lat = p.position?.lat;
  const lng = p.position?.lng;

  return lat !== undefined && lat !== null && !isNaN(lat) &&
         lng !== undefined && lng !== null && !isNaN(lng);
});

    // 2. Die Bedingung prüfen
    if (!enabled) {
      console.log("Abbruch: Komponente ist nicht 'enabled'");
      return;
    }

    if (validProjects.length === 0) {
      console.log("Abbruch: Keine gültigen Projekte zum Zoomen gefunden");
      return;
    }

    const coords = validProjects.map(p => [p.position.lat, p.position.lng]);
    const bounds = L.latLngBounds(coords);

    if (bounds.isValid()) {
      setTimeout(() => {
  // map.invalidateSize(); // Nur aktivieren, wenn das Layout (Sidebar) wegspringt
  map.flyToBounds(bounds, { // 'flyToBounds' ist oft schöner als 'fitBounds'
    padding: [50, 50],
    maxZoom: 14,
    duration: 1.0, // Schön gemütliche 2 Sekunden Fahrt
  });
}, 300);
    }
  }, [projects, enabled, map, mode]);

  return null;
}

function SettingsHeatmapLayer({ points, radius = 34, blur = 26 }) {
  const map = useMap();
  const layerRef = useRef([]);
  const retryTimerRef = useRef(null);
  const [currentZoom, setCurrentZoom] = useState(null);

  useEffect(() => {
    if (!map) return;

    const updateZoom = () => setCurrentZoom(map.getZoom());
    updateZoom();
    map.on('zoomend', updateZoom);

    return () => {
      map.off('zoomend', updateZoom);
    };
  }, [map]);

  useEffect(() => {
    if (!map) return;

    if (Array.isArray(layerRef.current) && layerRef.current.length > 0) {
      layerRef.current.forEach((layer) => map.removeLayer(layer));
      layerRef.current = [];
    }

    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    if (!Array.isArray(points) || points.length === 0) return;

    const size = map.getSize();
    if (!size || size.x <= 0 || size.y <= 0) {
      // In modals, Leaflet can momentarily report zero size; retry once after layout settles.
      retryTimerRef.current = setTimeout(() => {
        try {
          map.invalidateSize(false);
        } catch (e) {
          // No-op: if map is gone, next effect run handles cleanup.
        }
      }, 60);
      return () => {
        if (retryTimerRef.current) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
      };
    }

    try {
      const heatPoints = points
        .filter((point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lng))
        .map((point) => [point.lat, point.lng, point.intensity]);

      if (heatPoints.length === 0) return;

      const zoomValue = Number.isFinite(currentZoom) ? currentZoom : map.getZoom();
      const zoomFactor = zoomValue > 0 ? Math.min(3.2, Math.max(1, 14 / zoomValue)) : 1;
      const dynamicRadius = Math.round(radius * zoomFactor);
      const dynamicBlur = Math.round(blur * Math.min(2.2, Math.max(1, Math.sqrt(zoomFactor))));

      const layer = L.heatLayer(heatPoints, {
        radius: dynamicRadius,
        blur: dynamicBlur,
        maxZoom: 16,
        minOpacity: 0.2,
        // Colors represent hourly-rate intensity (low=red, high=green).
        gradient: {
          0.1: '#ef4444',
          0.35: '#f97316',
          0.55: '#eab308',
          0.75: '#84cc16',
          1: '#22c55e'
        }
      });

      layer.addTo(map);
      layerRef.current = [layer];
    } catch (err) {
      console.warn('Heatmap-Layer konnte noch nicht gezeichnet werden, neuer Versuch beim nächsten Render.', err);
    }

    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (Array.isArray(layerRef.current) && layerRef.current.length > 0) {
        layerRef.current.forEach((layer) => map.removeLayer(layer));
        layerRef.current = [];
      }
    };
  }, [map, points, radius, blur, currentZoom]);

  return null;
}

function SettingsMapStabilizer({ watchKey, points = [], companyLat = null, companyLng = null }) {
  const map = useMap();

  useEffect(() => {
    let cancelled = false;
    const timers = [];

    const safeInvalidate = () => {
      if (cancelled) return;
      try {
        map.invalidateSize(false);
      } catch (e) {
        // No-op when map was already unmounted.
      }
    };

    // Modal/layout transitions can report stale dimensions; re-check several times.
    [0, 80, 180, 320, 520].forEach((delay) => {
      const t = setTimeout(safeInvalidate, delay);
      timers.push(t);
    });

    const fitTimer = setTimeout(() => {
      if (cancelled) return;

      const fitPoints = [];
      points.forEach((point) => {
        if (Number.isFinite(point?.lat) && Number.isFinite(point?.lng)) {
          fitPoints.push([point.lat, point.lng]);
        }
      });

      if (Number.isFinite(companyLat) && Number.isFinite(companyLng)) {
        fitPoints.push([companyLat, companyLng]);
      }

      if (fitPoints.length === 0) return;

      try {
        map.flyToBounds(L.latLngBounds(fitPoints), {
          padding: [36, 36],
          maxZoom: 13,
          duration: 0.45
        });
      } catch (e) {
        // Ignore if map is not ready yet.
      }
    }, 220);

    timers.push(fitTimer);

    return () => {
      cancelled = true;
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [map, watchKey, points, companyLat, companyLng]);

  return null;
}

/* ================= ICONS ================= */
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const createIcon = (color) =>
  new L.Icon({
    iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
    shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    className: `leaflet-marker-icon leaflet-marker-icon-${color}`,
  });

const ICONS = {
  Offen: createIcon("green"),
  Geplant: createIcon("yellow"),
  Klärung: createIcon("red"),
  "Westnetznummer fehlt": createIcon("orange"),
  "In Bearbeitung": createIcon("blue"),
  "Fertig für Abrechnung": createIcon("violet"),
  "Proforma Müller": createIcon("grey"),
  "Proforma HSW": createIcon("teal"),
  "Proforma WN": createIcon("grey"),
  Abgerechnet: createIcon("black"),
};

const STATUS_COLORS = {
  Offen: "#06c200",
  Geplant: "#f1c40f",
  Klärung: "#ff0000",
  "Westnetznummer fehlt": "#e68a00",
  "In Bearbeitung": "#3498db",
  "Fertig für Abrechnung": "#9b59b6",
  "Proforma Müller": "#757575",
  "Proforma HSW": "#00897b",
  "Proforma WN": "#a1887f",
  Abgerechnet: "#000000",
};

const STATUS_ORDER = [
  "Offen",
  "Geplant",
  "Klärung",
  "Westnetznummer fehlt",
  "In Bearbeitung",
  "Fertig für Abrechnung",
  "Proforma Müller",
  "Proforma HSW",
  "Proforma WN",
  "Abgerechnet"
];

const getProjectStatuses = (project) => {
  let statuses = project?.statuses;
  if (typeof statuses === "string") {
    try {
      statuses = JSON.parse(statuses);
    } catch {
      statuses = null;
    }
  }

  const selectedStatuses = Array.isArray(statuses)
    ? statuses
    : [project?.status || "Offen"];
  return [...new Set(selectedStatuses.filter((status) => STATUS_ORDER.includes(status)))]
    .sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
};

const getStatusesReplacedBy = (newStatus) => {
  if (newStatus === "In Bearbeitung") return ["Offen"];
  if (newStatus === "Fertig für Abrechnung") return ["Offen", "Geplant", "In Bearbeitung"];
  return [];
};

let projectStatusGradientSequence = 0;

const createProjectStatusIcon = (project) => {
  const statuses = getProjectStatuses(project);
  if (statuses.length <= 1) return ICONS[statuses[0]] || ICONS.Offen;

  const gradientId = `project-status-gradient-${++projectStatusGradientSequence}`;
  const gradientStops = statuses.map((status, index) => {
    const offset = `${(index / statuses.length) * 100}%`;
    const endOffset = `${((index + 1) / statuses.length) * 100}%`;
    const color = STATUS_COLORS[status];
    return `<stop offset="${offset}" stop-color="${color}"/><stop offset="${endOffset}" stop-color="${color}"/>`;
  }).join("");
  const icon = L.divIcon({
    className: "project-status-map-icon",
    html: `<svg xmlns="http://www.w3.org/2000/svg" width="25" height="41" viewBox="0 0 25 41" aria-hidden="true"><path d="M12.5 0C5.6 0 0 5.6 0 12.5c0 9.4 12.5 28.5 12.5 28.5S25 21.9 25 12.5C25 5.6 19.4 0 12.5 0Z" fill="url(#${gradientId})" stroke="#fff" stroke-width="1"/><circle cx="12.5" cy="12.5" r="4.5" fill="#fff" stroke="#334155" stroke-width="1"/><defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">${gradientStops}</linearGradient></defs></svg>`,
    iconSize: [25, 41],
    iconAnchor: [12, 41]
  });
  return icon;
};

const DEFAULT_NACHKALKULATION = {
  stunden: "",
  gesamtHsw: "",
  gesamtMueller: "",
  subKosten: ""
};

const DEFAULT_AUFMASS_ALLGEMEIN = {
  transport: "",
  extraInfos: "",
  tatsaechlicheWerktage: "",
  einmessungWeggeschicktAm: "",
  materialbuchungErfolgtAm: "",
  proformaRechnungWeggeschicktAm: "",
  nachkalkulation: { ...DEFAULT_NACHKALKULATION }
};

const DEFAULT_AUFMASS = {
  allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN },
  masten: []
};

// Entspricht maxSize der JSON-Felder in pb_migrations/1793700200_raise_projects_limits.js.
const MAX_POCKETBASE_JSON_FIELD_BYTES = 20 * 1024 * 1024;

const MIN_HOURLY_RATE = 56;
const NORMAL_HOURLY_RATE = 59;
const VERY_GOOD_HOURLY_RATE = 68.9;
const EXCLUDED_NACHKALK_TYPES = new Set(["störung"]);
const WORK_DAYS_PER_WEEK = 5;
const MAST_OUTPUT_PER_DAY = {
  montage: 1.8,
  tausch: 1.2,
  demontage: 3.7
};
const LK_SIKA_HSW_FIELDS = [
  { key: 'lkMontieren', title: 'LK montieren (Stk)' },
  { key: 'lkDemontieren', title: 'LK demontieren (Stk)' },
  { key: 'lkTauschen', title: 'LK tauschen (Stk)' },
  { key: 'sikaMontieren', title: 'SiKa montieren (Stk)' },
  { key: 'sikaDemontieren', title: 'SiKa demontieren (Stk)' },
  { key: 'sikaTauschen', title: 'SiKa tauschen (Stk)' },
  { key: 'auslegerMontieren', title: 'Ausleger montieren (Stk)' },
  { key: 'auslegerDemontieren', title: 'Ausleger demontieren (Stk)' },
  { key: 'steckdosenanschlussMontieren', title: 'Steckdosenanschluss montieren (Stk)' },
];

const MAST_LV_POSITION_DEFS = [
  { key: 'lv_2_1_10', action: 'montage', group: 'gerade', height: 'bis5', title: 'LV-2.1.10 Lichtmast bis 5,00 m Lichtpunkthöhe errichten (Stk)' },
  { key: 'lv_2_1_30', action: 'montage', group: 'gerade', height: '5bis8', title: 'LV-2.1.30 Lichtmast errichten 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_20', action: 'demontage', group: 'gerade', height: 'bis5', title: 'LV-2.1.20 Lichtmast bis 5,00 m Lichtpunkthöhe demontieren (Stk)' },
  { key: 'lv_2_1_40', action: 'demontage', group: 'gerade', height: '5bis8', title: 'LV-2.1.40 Lichtmast demontieren 5,01 m bis 8,00 m (Stk)' },
  { key: 'lv_2_1_50', action: 'montage', group: 'gebogen', height: 'bis5', title: 'LV-2.1.50 Lichtmast gebogen errichten bis 5,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_70', action: 'montage', group: 'gebogen', height: '5bis8', title: 'LV-2.1.70 Lichtmast gebogen errichten 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_60', action: 'demontage', group: 'gebogen', height: 'bis5', title: 'LV-2.1.60 Lichtmast gebogen demontieren bis 5,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_80', action: 'demontage', group: 'gebogen', height: '5bis8', title: 'LV-2.1.80 Lichtmast gebogen demontieren 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_90', action: 'montage', group: 'pvc', height: 'bis5', title: 'LV-2.1.90 Lichtmast in PVC-Rohr bis 5,00 m Lichtpunkthöhe errichten (Stk)' },
  { key: 'lv_2_1_100', action: 'montage', group: 'pvc', height: '5bis8', title: 'LV-2.1.100 Lichtmast in PVC-Rohr errichten 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_110', action: 'demontage', group: 'pvc', height: 'bis5', title: 'LV-2.1.110 Lichtmast in PVC-Rohr demontieren bis 5,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_120', action: 'demontage', group: 'pvc', height: '5bis8', title: 'LV-2.1.120 Lichtmast in PVC-Rohr demontieren 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_130', action: 'montage', group: 'flansch', height: 'bis5', title: 'LV-2.1.130 Lichtmast mit Flansch bis 5,00 m Lichtpunkthöhe errichten (Stk)' },
  { key: 'lv_2_1_140', action: 'montage', group: 'flansch', height: '5bis8', title: 'LV-2.1.140 Lichtmast mit Flansch errichten 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_150', action: 'demontage', group: 'flansch', height: 'bis5', title: 'LV-2.1.150 Lichtmast mit Flansch demontieren bis 5,00 m Lichtpunkthöhe (Stk)' },
  { key: 'lv_2_1_160', action: 'demontage', group: 'flansch', height: '5bis8', title: 'LV-2.1.160 Lichtmast mit Flansch demontieren 5,01 m bis 8,00 m Lichtpunkthöhe (Stk)' }
];

const MAST_LV_POSITION_LOOKUP = MAST_LV_POSITION_DEFS.reduce((acc, def) => {
  acc[`${def.action}|${def.group}|${def.height}`] = def.key;
  return acc;
}, {});

const ORDER_EXPORT_FIELD_OPTIONS = [
  { key: "name", label: "Projektname", width: 34 },
  { key: "type", label: "Typ", width: 18 },
  { key: "status", label: "Status", width: 26 },
  { key: "createdDate", label: "Erstellt am", width: 16 },
  { key: "updatedDate", label: "Zuletzt geändert", width: 18 },
  { key: "address", label: "Adresse", width: 44 },
  { key: "westnetz", label: "Westnetznummer", width: 30 },
  { key: "pgk", label: "PGK", width: 18 },
  { key: "ab_hsw", label: "AB HSW", width: 14 },
  { key: "ab_mueller", label: "AB Müller", width: 14 },
  { key: "zeitbedarf", label: "Zeitbedarf", width: 14 },
  { key: "tatsaechlicheWerktage", label: "Tatsächlich gebraucht (WT)", width: 22 },
  { key: "mastenTotal", label: "Masten gesamt", width: 14 },
  { key: "mastenMontage", label: "Masten Montage", width: 16 },
  { key: "mastenTausch", label: "Masten Tausch", width: 14 },
  { key: "mastenDemontage", label: "Masten Demontage", width: 18 },
  { key: "einmessungWeggeschicktAm", label: "Einmessung weggeschickt am", width: 24 },
  { key: "materialbuchungErfolgtAm", label: "Materialbuchung erfolgt am", width: 24 },
  { key: "proformaRechnungWeggeschicktAm", label: "Proforma Rechnung weggeschickt am", width: 30 },
  { key: "stunden", label: "Nachkalk Stunden", width: 16 },
  { key: "hourlyRate", label: "Nachkalk EUR/h", width: 16 },
  { key: "gesamtHsw", label: "Nachkalk HSW EUR", width: 18 },
  { key: "gesamtMueller", label: "Nachkalk Müller EUR", width: 20 },
  { key: "subKosten", label: "Sub-/Fremdkosten EUR", width: 20 },
  { key: "gesamt", label: "Gesamt netto EUR", width: 18 },
  { key: "notes", label: "Notizen", width: 40 }
];

const DEFAULT_ORDER_EXPORT_FIELDS = ORDER_EXPORT_FIELD_OPTIONS.map((field) => field.key);

const normalizeProjectType = (value) => String(value || "").trim().toLowerCase();
const isKonzeptProjectType = (value) => normalizeProjectType(value) === "konzept";
const isExcludedFromNachkalk = (type) => EXCLUDED_NACHKALK_TYPES.has(normalizeProjectType(type));
const isMontageRelatedAction = (action) => normalizeProjectType(action) === "montage";
const getMastActionColorClass = (action) => {
  if (action === LK_SIKA_TAUSCH_ACTION) return "mast-action-lk-tausch";
  if (action === "Demontage") return "mast-action-demontage";
  if (action === "Tausch") return "mast-action-tausch";
  return "mast-action-montage";
};

const getMastHeightBucket = (heightValue) => {
  const height = parseNumberInput(heightValue);
  if (height <= 0) return null;
  if (height <= 5) return "bis5";
  if (height <= 8) return "5bis8";
  return null;
};

const normalizeFoundationGroup = (foundationType) => {
  const normalized = normalizeProjectType(foundationType);
  if (normalized.includes('pvc')) return 'pvc';
  if (normalized.includes('flansch')) return 'flansch';
  return 'fundament';
};

const normalizeMastShape = (mastType) => {
  const normalized = normalizeProjectType(mastType);
  return normalized === 'gebogen' ? 'gebogen' : 'gerade';
};

const resolveMastLvGroup = (foundationType, mastType) => {
  const foundationGroup = normalizeFoundationGroup(foundationType);
  if (foundationGroup === 'pvc' || foundationGroup === 'flansch') return foundationGroup;
  return normalizeMastShape(mastType);
};

const getMastLvPositionKey = ({ action, foundationType, mastType, heightValue }) => {
  const normalizedAction = normalizeProjectType(action);
  if (normalizedAction !== 'montage' && normalizedAction !== 'demontage') return null;

  const heightBucket = getMastHeightBucket(heightValue);
  if (!heightBucket) return null;

  const group = resolveMastLvGroup(foundationType, mastType);
  return MAST_LV_POSITION_LOOKUP[`${normalizedAction}|${group}|${heightBucket}`] || null;
};

const parseNumberInput = (value) => {
  const num = Number(String(value || "").replace(',', '.').trim());
  return Number.isFinite(num) ? num : 0;
};

const parseCoordinateInput = (value) => {
  const num = Number(String(value || "").replace(',', '.').trim());
  return Number.isFinite(num) ? num : null;
};

const toRadians = (value) => (Number(value) || 0) * (Math.PI / 180);

const calculateDistanceKm = (lat1, lng1, lat2, lng2) => {
  if (![lat1, lng1, lat2, lng2].every((value) => Number.isFinite(value))) return null;
  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
};

const formatWorkDaysLabel = (fullDays = 0) => {
  const safeDays = Math.max(0, Number(fullDays) || 0);
  const weeks = Math.floor(safeDays / WORK_DAYS_PER_WEEK);
  const remainingDays = safeDays % WORK_DAYS_PER_WEEK;
  return `${weeks}W ${remainingDays}T`;
};

const formatEuro = (value) => `${(Number(value) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;

const createExtraSurface = () => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  typ: "Platten",
  x: "",
  y: ""
});

const normalizeExtraSurfaces = (surfaces) => {
  if (!Array.isArray(surfaces)) return [];
  return surfaces
    .filter((entry) => entry && typeof entry === "object")
    .map((entry, idx) => ({
      id: entry.id || `surface-${idx}`,
      typ: normalizeSurfaceType(entry.typ),
      x: entry.x || "",
      y: entry.y || ""
    }));
};

const createGrabenSurface = () => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  typ: "Platten",
  laenge: ""
});

const getMastAssignedSurfaces = (mast = {}) => {
  const base = normalizeSurfaceType(mast.oberflaeche || "Grass");
  const extra = normalizeExtraSurfaces(mast.oberflaechenExtra).map((entry) => normalizeSurfaceType(entry.typ));
  return Array.from(new Set([base, ...extra]));
};

const getMastSurfaceAreasByType = (mast = {}) => {
  const result = {};

  const addArea = (surfaceType, xVal, yVal) => {
    const type = normalizeSurfaceType(surfaceType);
    if (type === "Grass") return;
    const area = (parseFloat(String(xVal || "").replace(',', '.')) || 0) * (parseFloat(String(yVal || "").replace(',', '.')) || 0);
    if (area <= 0) return;
    result[type] = (result[type] || 0) + area;
  };

  addArea(mast.oberflaeche || "Grass", mast.oberflaecheX, mast.oberflaecheY);
  normalizeExtraSurfaces(mast.oberflaechenExtra).forEach((entry) => {
    addArea(entry.typ, entry.x, entry.y);
  });

  return result;
};

const calculateArea = (xVal, yVal) => {
  const width = parseFloat(String(xVal || "").replace(',', '.')) || 0;
  const height = parseFloat(String(yVal || "").replace(',', '.')) || 0;
  return width * height;
};

const formatDateToDDMMYYYY = (date) => {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  return `${day}.${month}.${year}`;
};

const normalizeDateValue = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  // Bereits im Ziel-Format dd.mm.yyyy.
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(raw)) return raw;

  // dd/mm/yyyy in dd.mm.yyyy umwandeln.
  const slashMatch = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (slashMatch) {
    const [, day, month, year] = slashMatch;
    return `${day}.${month}.${year}`;
  }

  // yyyy-mm-dd oder yyyy-mm-ddThh:mm:ss.
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return `${day}.${month}.${year}`;
  }

  // dd.mm.yyyy beibehalten.
  const dotMatch = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dotMatch) {
    return raw;
  }

  // Freitext/Teileingabe unveraendert lassen.
  return raw;
};

const getTodayDateString = () => formatDateToDDMMYYYY(new Date());
const getCurrentYearStartDateString = () => formatDateToDDMMYYYY(new Date(new Date().getFullYear(), 0, 1));

const startOfDay = (date) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
};

const addDays = (date, days) => {
  const d = startOfDay(date);
  d.setDate(d.getDate() + days);
  return d;
};

const isWeekendDay = (date) => {
  const day = date.getDay();
  return day === 0 || day === 6;
};

const getMondayOfWeek = (date) => {
  const d = startOfDay(date);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return addDays(d, diffToMonday);
};

const diffInDays = (from, to) => Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86400000);

// Zaehlt den Startwerktag als Tag 1 und ueberspringt Wochenenden.
const addWorkDaysToDate = (startDate, workDaysCount) => {
  let date = startOfDay(startDate);
  while (isWeekendDay(date)) date = addDays(date, 1);

  let remaining = Math.max(1, Math.round(workDaysCount || 1));
  let counted = 1;
  while (counted < remaining) {
    date = addDays(date, 1);
    if (!isWeekendDay(date)) counted += 1;
  }
  return date;
};

const countWorkDaysInclusive = (start, end) => {
  let count = 0;
  let d = startOfDay(start);
  const endDay = startOfDay(end);
  while (d.getTime() <= endDay.getTime()) {
    if (!isWeekendDay(d)) count += 1;
    d = addDays(d, 1);
  }
  return count;
};

const BZP_COLOR_PALETTE = [
  '#0284c7', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777',
  '#0891b2', '#65a30d', '#ea580c', '#4f46e5', '#be123c', '#0d9488'
];

// Zwei Zeitraeume "beruehren" sich, wenn sie sich ueberlappen oder direkt aneinandergrenzen.
const rangesTouch = (aStart, aEnd, bStart, bEnd) =>
  addDays(aEnd, 1).getTime() >= bStart.getTime() && addDays(bEnd, 1).getTime() >= aStart.getTime();

const getTouchingEntryColors = (crews, scheduleEntries, crewId, start, end, excludeEntryId) => {
  const crewIndex = crews.findIndex((c) => c.id === crewId);
  const neighborCrewIds = new Set([crewId]);
  if (crewIndex > 0) neighborCrewIds.add(crews[crewIndex - 1].id);
  if (crewIndex >= 0 && crewIndex < crews.length - 1) neighborCrewIds.add(crews[crewIndex + 1].id);

  const colors = new Set();
  scheduleEntries.forEach((entry) => {
    if (entry.id === excludeEntryId || !entry.color || !neighborCrewIds.has(entry.crew)) return;
    const eStart = startOfDay(new Date(entry.start_date));
    const eEnd = startOfDay(new Date(entry.end_date));
    if (rangesTouch(start, end, eStart, eEnd)) colors.add(entry.color);
  });
  return colors;
};

// Waehlt eine Palettenfarbe, die keinen im selben oder benachbarten Truppen-Zeitraum beruehrenden Eintrag trifft.
const pickEntryColor = (crews, scheduleEntries, crewId, start, end, excludeEntryId) => {
  const used = getTouchingEntryColors(crews, scheduleEntries, crewId, start, end, excludeEntryId);
  return BZP_COLOR_PALETTE.find((color) => !used.has(color)) || BZP_COLOR_PALETTE[Math.floor(Math.random() * BZP_COLOR_PALETTE.length)];
};

const getISOWeekNumber = (date) => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  return 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86400000));
};

const getProfitabilityColor = (hourlyRate, minRate = 35, maxRate = 95) => {
  const rate = Number(hourlyRate) || 0;
  const safeMin = Number(minRate) || 0;
  const safeMax = Number(maxRate) || 1;
  const goodStart = NORMAL_HOURLY_RATE;

  if (rate <= safeMin) return 'rgb(239, 68, 68)';

  // Unterhalb "gut": rot -> gelbgruen
  if (rate < goodStart) {
    const t = Math.max(0, Math.min(1, (rate - safeMin) / Math.max(0.0001, (goodStart - safeMin))));
    const red = Math.round(239 * (1 - t) + 163 * t);
    const green = Math.round(68 * (1 - t) + 230 * t);
    const blue = Math.round(68 * (1 - t) + 53 * t);
    return `rgb(${red}, ${green}, ${blue})`;
  }

  // Ab "gut" (ca. 59/60): klar gruen, Richtung sehr gut wird satter.
  const t = Math.max(0, Math.min(1, (rate - goodStart) / Math.max(0.0001, (safeMax - goodStart))));
  const red = Math.round(34 * (1 - t) + 21 * t);
  const green = Math.round(197 * (1 - t) + 128 * t);
  const blue = Math.round(94 * (1 - t) + 61 * t);
  return `rgb(${red}, ${green}, ${blue})`;
};

/* ================= MAP CLICK ================= */
function MapClickHandler({ mode, onPick, setAddress }) {
  useMapEvents({
    async click(e) {
      if (mode !== "create") return;

      const lat = e.latlng.lat;
      const lng = e.latlng.lng;

      onPick({ lat, lng });

      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`
        );
        const data = await res.json();

        if (data?.display_name) {
          setAddress(data.display_name);
        }
      } catch (err) {
        console.error("Reverse Geocoding Fehler", err);
      }
    },
  });

  return null;
}

const BZP_DAY_WIDTH = 34;
const BZP_ROW_HEIGHT = 46;
const BZP_ENTRY_HEIGHT = 24;
const BZP_ENTRY_GAP = 6;
const BZP_HEADER_HEIGHT = 40;
const BZP_WEEK_ROW_HEIGHT = 22;
const BZP_LABEL_WIDTH = 170;
const BZP_HANDLE_WIDTH = 8;
const BZP_OVERVIEW_WEEKS = 14;

function BauzeitenplanModal({
  open,
  onClose,
  projectRows,
  crews,
  scheduleEntries,
  onCreateEntry,
  onUpdateEntry,
  onDeleteEntry,
  onCreateFreetextEntry,
  onOpenProject,
  readOnly = false,
  setToast
}) {
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState("name-asc");
  const [selectedTypeFilters, setSelectedTypeFilters] = useState(["Anfahrschaden", "Konzept", "Sonstiges"]);
  const [typeFilterOpen, setTypeFilterOpen] = useState(false);
  const [viewMode, setViewMode] = useState("week");
  const [viewDate, setViewDate] = useState(() => startOfDay(new Date()));
  const [calendarZoom, setCalendarZoom] = useState(1);
  const [todayFocusRequest, setTodayFocusRequest] = useState(0);
  const [rowHeights, setRowHeights] = useState({});
  const [draggingId, setDraggingId] = useState(null);
  const [livePreview, setLivePreview] = useState(null);
  const [selection, setSelection] = useState(null);
  const [freetextPrompt, setFreetextPrompt] = useState(null);
  const dragMovedRef = useRef(false);
  const projectTypeFilterRef = useRef(null);
  const calendarViewportRef = useRef(null);
  const processedTodayFocusRef = useRef(0);

  useEffect(() => {
    if (!typeFilterOpen) return undefined;
    const handleOutsideClick = (event) => {
      if (projectTypeFilterRef.current && !projectTypeFilterRef.current.contains(event.target)) {
        setTypeFilterOpen(false);
      }
    };
    // ESC schließt nur das Dropdown, nicht den ganzen Bauzeitenplan
    const handleEscape = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setTypeFilterOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape, true);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape, true);
    };
  }, [typeFilterOpen]);

  useEffect(() => {
    if (!open || todayFocusRequest === processedTodayFocusRef.current) return undefined;
    processedTodayFocusRef.current = todayFocusRequest;
    const frameId = window.requestAnimationFrame(() => {
      const viewport = calendarViewportRef.current;
      if (!viewport) return;
      const rangeStart = viewMode === "month"
        ? new Date(viewDate.getFullYear(), viewDate.getMonth(), 1)
        : getMondayOfWeek(viewDate);
      const today = startOfDay(new Date());
      const dayWidth = Math.round((viewMode === "week" ? 120 : BZP_DAY_WIDTH) * calendarZoom);
      const dayIndex = Math.max(0, diffInDays(rangeStart, today));
      viewport.scrollLeft = Math.max(0, dayIndex * dayWidth - (viewport.clientWidth - dayWidth) / 2);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [open, todayFocusRequest, viewMode, viewDate, calendarZoom]);

  if (!open) return null;

  const rangeStart = viewMode === "week"
    ? getMondayOfWeek(viewDate)
    : viewMode === "month"
      ? new Date(viewDate.getFullYear(), viewDate.getMonth(), 1)
      : getMondayOfWeek(viewDate);
  const visibleDayCount = viewMode === "week"
    ? 7
    : viewMode === "month"
      ? new Date(rangeStart.getFullYear(), rangeStart.getMonth() + 1, 0).getDate()
      : BZP_OVERVIEW_WEEKS * 7;
  const dayWidth = Math.round((viewMode === "week" ? 120 : BZP_DAY_WIDTH) * calendarZoom);
  const days = Array.from({ length: visibleDayCount }, (_, i) => addDays(rangeStart, i));
  const todayISO = startOfDay(new Date()).getTime();
  const knownProjectTypes = ["Konzept", "Anfahrschaden", "Störung", "LK-Tausch", "Sonstiges"];
  const typeFilterOptions = [
    { value: "Alle", label: "Alle" },
    ...Array.from(new Set([...knownProjectTypes, ...projectRows.map((row) => row.type).filter(Boolean)]))
      .sort((a, b) => a.localeCompare(b, "de"))
      .map((type) => ({ value: type, label: type }))
  ];
  const typeFilterSummary = selectedTypeFilters.includes("Alle") || selectedTypeFilters.length === 0
    ? "Alle"
    : selectedTypeFilters.length === 1
      ? selectedTypeFilters[0]
      : `${selectedTypeFilters.length} ausgewählt`;

  const toggleProjectTypeFilter = (value) => {
    if (value === "Alle") {
      setSelectedTypeFilters(["Alle"]);
      return;
    }
    const allTypes = typeFilterOptions.map((option) => option.value).filter((type) => type !== "Alle");
    const current = selectedTypeFilters.includes("Alle") ? allTypes : selectedTypeFilters;
    const next = current.includes(value) ? current.filter((type) => type !== value) : [...current, value];
    setSelectedTypeFilters(next.length === 0 || allTypes.every((type) => next.includes(type)) ? ["Alle"] : next);
  };

  const filteredRows = projectRows
    .filter((row) => {
      const q = search.trim().toLowerCase();
      const matchesSearch = !q || row.name.toLowerCase().includes(q) || (row.address || "").toLowerCase().includes(q);
      const matchesType = selectedTypeFilters.includes("Alle") || selectedTypeFilters.length === 0 || selectedTypeFilters.includes(row.type);
      return matchesSearch && matchesType;
    })
    .sort((a, b) => {
      if (sortKey === "name-asc") return a.name.localeCompare(b.name);
      if (sortKey === "name-desc") return b.name.localeCompare(a.name);
      if (sortKey === "weeks-desc") return b.zeitbedarfWeeks - a.zeitbedarfWeeks;
      if (sortKey === "weeks-asc") return a.zeitbedarfWeeks - b.zeitbedarfWeeks;
      if (sortKey === "remaining-desc") return b.remainingWorkDays - a.remainingWorkDays;
      if (sortKey === "created-desc") return String(b.created).localeCompare(String(a.created));
      return 0;
    });

  const navigateCalendar = (amount) => {
    setViewDate((current) => {
      if (viewMode === "week") return addDays(current, amount * 7);
      const next = new Date(current);
      next.setDate(1);
      next.setMonth(next.getMonth() + amount);
      return next;
    });
  };

  const beginRowResize = (e, crewId, currentHeight) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const onMove = (moveEvent) => {
      const nextHeight = Math.max(BZP_ROW_HEIGHT, Math.min(320, currentHeight + moveEvent.clientY - startY));
      setRowHeights((current) => ({ ...current, [crewId]: nextHeight }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const getCrewRowLayout = (crew) => {
    const laneEnds = [];
    const laneHeights = [];
    const entries = scheduleEntries
      .filter((entry) => livePreview?.entryId === entry.id
        ? livePreview.crewId === crew.id
        : entry.crew === crew.id)
      .map((entry) => {
        const isPreview = livePreview?.entryId === entry.id;
        const start = isPreview ? livePreview.start : startOfDay(new Date(entry.start_date));
        const end = isPreview ? livePreview.end : startOfDay(new Date(entry.end_date));
        const left = diffInDays(rangeStart, start) * dayWidth;
        const width = (diffInDays(start, end) + 1) * dayWidth;
        const visibleLeft = Math.max(0, left);
        const visibleRight = Math.min(visibleDayCount * dayWidth, left + width);
        const label = entry.expand?.project?.name || entry.notes || "(ohne Titel)";
        if (visibleRight <= visibleLeft) return null;
        const visibleWidth = visibleRight - visibleLeft;
        const textWidth = Math.ceil(label.length * 7) + 12;
        const showCaption = viewMode === "week";
        const captionWidth = visibleWidth;
        const captionLineCount = Math.max(1, Math.ceil(textWidth / Math.max(1, captionWidth - 12)));
        const captionHeight = showCaption ? captionLineCount * 14 + 4 : 0;
        return {
          entry,
          isPreview,
          label,
          left: visibleLeft,
          width: visibleWidth,
          displayWidth: visibleWidth,
          showCaption,
          captionWidth,
          captionHeight,
          itemHeight: BZP_ENTRY_HEIGHT + (showCaption ? captionHeight + 2 : 0),
          laneEnd: visibleRight
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.left - b.left || String(a.entry.id).localeCompare(String(b.entry.id)))
      .map((item) => {
        let lane = laneEnds.findIndex((laneEnd) => laneEnd <= item.left);
        if (lane === -1) lane = laneEnds.length;
        laneEnds[lane] = item.laneEnd;
        laneHeights[lane] = Math.max(laneHeights[lane] || 0, item.itemHeight);
        return { ...item, lane };
      });
    const laneTops = [];
    laneHeights.forEach((height, index) => {
      laneTops[index] = index === 0 ? 5 : laneTops[index - 1] + laneHeights[index - 1] + BZP_ENTRY_GAP;
    });
    const contentHeight = Math.max(BZP_ROW_HEIGHT, laneHeights.reduce((height, laneHeight) => height + laneHeight, 10) + Math.max(0, laneHeights.length - 1) * BZP_ENTRY_GAP);
    return {
      entries: entries.map((item) => ({ ...item, top: laneTops[item.lane] })),
      height: Math.max(contentHeight, rowHeights[crew.id] || BZP_ROW_HEIGHT)
    };
  };
  const crewRowLayouts = new Map(crews.map((crew) => [crew.id, getCrewRowLayout(crew)]));

  const handleDrop = (e, crewId) => {
    e.preventDefault();
    const projectId = e.dataTransfer.getData('text/plain');
    if (!projectId) return;
    const rowEl = e.currentTarget;
    const rect = rowEl.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const dayIndex = Math.max(0, Math.min(visibleDayCount - 1, Math.floor(offsetX / dayWidth)));
    const dropDate = addDays(rangeStart, dayIndex);
    onCreateEntry(projectId, crewId, dropDate);
  };

  // Verschieben/Verlaengern/Verkuerzen eines bestehenden Kalendereintrags per Pointer-Drag.
  const beginEntryDrag = (e, entry, mode) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const originalStart = startOfDay(new Date(entry.start_date));
    const originalEnd = startOfDay(new Date(entry.end_date));
    dragMovedRef.current = false;
    const getCrewAtPoint = (clientX, clientY) => {
      const row = document.elementFromPoint(clientX, clientY)?.closest('[data-bzp-crew-id]');
      const crewId = row?.getAttribute('data-bzp-crew-id');
      return crews.some((crew) => crew.id === crewId) ? crewId : entry.crew;
    };

    const computeRange = (clientX) => {
      const deltaDays = Math.round((clientX - startX) / dayWidth);
      let newStart = originalStart;
      let newEnd = originalEnd;
      if (mode === 'move') {
        newStart = addDays(originalStart, deltaDays);
        newEnd = addDays(originalEnd, deltaDays);
      } else if (mode === 'resize-left') {
        newStart = addDays(originalStart, deltaDays);
        if (newStart.getTime() > originalEnd.getTime()) newStart = originalEnd;
      } else if (mode === 'resize-right') {
        newEnd = addDays(originalEnd, deltaDays);
        if (newEnd.getTime() < originalStart.getTime()) newEnd = originalStart;
      }
      return { newStart, newEnd };
    };

    const onMove = (moveEvent) => {
      const { newStart, newEnd } = computeRange(moveEvent.clientX);
      const crewId = getCrewAtPoint(moveEvent.clientX, moveEvent.clientY);
      if (newStart.getTime() !== originalStart.getTime() || newEnd.getTime() !== originalEnd.getTime() || crewId !== entry.crew) {
        dragMovedRef.current = true;
      }
      setLivePreview({ entryId: entry.id, start: newStart, end: newEnd, crewId });
    };

    const onUp = (upEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setLivePreview(null);
      const { newStart, newEnd } = computeRange(upEvent.clientX);
      const crewId = getCrewAtPoint(upEvent.clientX, upEvent.clientY);
      if (newStart.getTime() !== originalStart.getTime() || newEnd.getTime() !== originalEnd.getTime() || crewId !== entry.crew) {
        onUpdateEntry(entry.id, { start_date: newStart.toISOString(), end_date: newEnd.toISOString(), crew: crewId });
      }
    };

    const onCancel = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setLivePreview(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Freitext-Eintrag durch Aufziehen eines Zeitraums auf einer leeren Truppen-Zeile anlegen.
  const beginRowSelection = (e, crewId) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const startDayIndex = Math.max(0, Math.min(visibleDayCount - 1, Math.floor((e.clientX - rect.left) / dayWidth)));
    let currentDayIndex = startDayIndex;
    setSelection({ crewId, from: startDayIndex, to: startDayIndex });

    const onMove = (moveEvent) => {
      currentDayIndex = Math.max(0, Math.min(visibleDayCount - 1, Math.floor((moveEvent.clientX - rect.left) / dayWidth)));
      setSelection({ crewId, from: Math.min(startDayIndex, currentDayIndex), to: Math.max(startDayIndex, currentDayIndex) });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setSelection(null);
      const from = Math.min(startDayIndex, currentDayIndex);
      const to = Math.max(startDayIndex, currentDayIndex);
      setFreetextPrompt({ crewId, from, to, text: '' });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const submitFreetextPrompt = () => {
    if (!freetextPrompt) return;
    const text = freetextPrompt.text.trim();
    if (text) {
      onCreateFreetextEntry(freetextPrompt.crewId, addDays(rangeStart, freetextPrompt.from), addDays(rangeStart, freetextPrompt.to), text);
    }
    setFreetextPrompt(null);
  };

  return (
    <div
      onClick={onClose}
      className="jsx-style-b2b3e31fe0"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="jsx-style-f37debde2a"
      >
        <div className="jsx-style-b976126d9d" >
          <h3 className="jsx-style-c45ee5e511" >Bauzeitenplan{readOnly ? " (nur Ansicht)" : ""}</h3>
          <div className="jsx-style-2755deced1" >
            <button onClick={onClose} className="jsx-style-9b27dfe3fb" >Schließen</button>
          </div>
        </div>

        <div className="jsx-style-3ed8490931" >
          {/* Linke Liste: Baustellen */}
          <div className="jsx-style-ab783f249d" >
            <input
              type="text"
              placeholder="Baustelle suchen..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="mast-input-base jsx-style-46172dc47f"

            />
            <div className="filter-multi jsx-style-ab4876db6b" ref={projectTypeFilterRef} >
              <label className="filter-multi-label jsx-style-26123368f0" >Auftragstyp</label>
              <button
                type="button"
                onClick={() => setTypeFilterOpen((previous) => !previous)}
                className="filter-multi-toggle filter-multi-toggle-export"
              >
                <span className="filter-multi-toggle-text">{typeFilterSummary}</span>
                <span className="filter-multi-arrow">▾</span>
              </button>
              {typeFilterOpen && (
                <div className="filter-multi-menu filter-multi-menu-export">
                  {typeFilterOptions.map((option) => {
                    const checked = selectedTypeFilters.includes("Alle") || selectedTypeFilters.includes(option.value);
                    return (
                      <label
                        key={option.value}
                        className="filter-multi-option"
                        onDoubleClick={() => setSelectedTypeFilters(option.value === "Alle" ? ["Alle"] : [option.value])}
                      >
                        <input
                          type="checkbox"
                          className="filter-multi-checkbox"
                          checked={checked}
                          onChange={() => toggleProjectTypeFilter(option.value)}
                        />
                        <span className="filter-multi-option-text">{option.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <select value={sortKey} onChange={(e) => setSortKey(e.target.value)} className="mast-input-base jsx-style-46172dc47f" >
              <option value="name-asc">Name (A-Z)</option>
              <option value="name-desc">Name (Z-A)</option>
              <option value="weeks-desc">Zeitbedarf (viel zuerst)</option>
              <option value="weeks-asc">Zeitbedarf (wenig zuerst)</option>
              <option value="remaining-desc">Offene Werktage (viel zuerst)</option>
              <option value="created-desc">Erstellt (neu zuerst)</option>
            </select>
            <div className="jsx-style-5b31790982" >
              Baustellen per Drag & Drop einer Truppe im Kalender zuordnen. Einträge vertikal ziehen, um sie einer anderen Truppe zuzuweisen. Freie Fläche im Kalender aufziehen für Freitext.
            </div>
            <div className="jsx-style-78b9924ceb" >
              {filteredRows.length === 0 && (
                <div className="jsx-style-1aa5c7297a" >Keine Baustellen mit Zeitbedarf gefunden.</div>
              )}
              {filteredRows.map((row) => {
                const assignedCount = scheduleEntries.filter((entry) => entry.project === row.id).length;
                return (
                  <div
                    key={row.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', row.id);
                      e.dataTransfer.effectAllowed = 'copy';
                      setDraggingId(row.id);
                    }}
                    onDragEnd={() => setDraggingId(null)}
                    className="jsx-style-41950d9d66" style={{ opacity: draggingId === row.id ? 0.4 : 1 }}
                    title={row.address}
                  >
                    <div className="jsx-style-071a8e9fff" >
                      <strong className="jsx-style-f61f4b2d9b" >{row.name}</strong>
                      {assignedCount > 0 && (
                        <span className="jsx-style-2d6fba3c64" >
                          {assignedCount}x geplant
                        </span>
                      )}
                    </div>
                    <div className="jsx-style-fba9fd3e71" >{row.address}</div>
                    <div className="jsx-style-48823907cd" >
                      Auftragstyp: {row.type}
                    </div>
                    <div className="jsx-style-54e283d2ef" >
                      Zeitbedarf: {row.isKonzept ? (row.zeitbedarfWeeks > 0 ? `${row.zeitbedarfWeeks} Wochen (${row.workDays} WT)` : '–') : '1 WT'}
                    </div>
                    {row.workDays > 0 && (
                      <div className="jsx-style-2286b0d3c9" style={{ color: row.remainingWorkDays > 0 ? '#fbbf24' : '#4ade80' }}>
                        {row.scheduledWorkDays} / {row.workDays} WT verplant
                        {row.remainingWorkDays > 0 ? ` · ${row.remainingWorkDays} WT offen` : ' · vollständig verplant'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Rechte Seite: Truppenverwaltung + Kalender */}
          <div className="jsx-style-d822e95891" >
            <div className="jsx-style-82d1f35996" >
              <div role="group" aria-label="Kalendersteuerung" className="jsx-style-e460430bab" >
                <button
                  type="button"
                  aria-label="Zurück"
                  title="Zurück"
                  onClick={() => navigateCalendar(-1)}
                  className="jsx-style-ca8c925d31"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="m10 3-5 5 5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Heute"
                  title="Heute"
                  onClick={() => {
                    setViewDate(startOfDay(new Date()));
                    setTodayFocusRequest((request) => request + 1);
                  }}
                  className="jsx-style-917d107f81"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect x="2" y="3.5" width="12" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M5 2v3M11 2v3M2 6.5h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    <circle cx="8" cy="9.75" r="1.25" fill="currentColor" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Weiter"
                  title="Weiter"
                  onClick={() => navigateCalendar(1)}
                  className="jsx-style-ca8c925d31"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <span aria-hidden="true" className="jsx-style-f22a602cab"  />
                <button
                  type="button"
                  aria-label="Tage verkleinern"
                  title="Tage verkleinern"
                  disabled={calendarZoom <= 0.75}
                  onClick={() => setCalendarZoom((zoom) => Math.max(0.75, Math.round((zoom - 0.25) * 100) / 100))}
                  className="jsx-style-e2ffcd666c" style={{ color: calendarZoom <= 0.75 ? '#475569' : '#cbd5e1', cursor: calendarZoom <= 0.75 ? 'default' : 'pointer' }}
                >
                  −
                </button>
                <span aria-live="polite" className="jsx-style-6f0368e050" >
                  {Math.round(calendarZoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Tage vergrößern"
                  title="Tage vergrößern"
                  disabled={calendarZoom >= 2.5}
                  onClick={() => setCalendarZoom((zoom) => Math.min(2.5, Math.round((zoom + 0.25) * 100) / 100))}
                  className="jsx-style-e2ffcd666c" style={{ color: calendarZoom >= 2.5 ? '#475569' : '#cbd5e1', cursor: calendarZoom >= 2.5 ? 'default' : 'pointer' }}
                >
                  +
                </button>
                <span aria-hidden="true" className="jsx-style-f22a602cab"  />
                {[
                  { value: 'week', label: 'Woche' },
                  { value: 'month', label: 'Monat' },
                  { value: 'overview', label: 'Mehrere Wochen' }
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={`Ansicht: ${option.label}`}
                    aria-pressed={viewMode === option.value}
                    onClick={() => setViewMode(option.value)}
                    className="jsx-style-7a07ca67ae" style={{ color: viewMode === option.value ? '#f8fafc' : '#94a3b8', background: viewMode === option.value ? '#2563eb' : 'transparent', fontWeight: viewMode === option.value ? 700 : 500 }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="jsx-style-31272445c4" >
              {/* Sticky Trupp-Namen links */}
              <div className="jsx-style-2e13899d1a" style={{ width: BZP_LABEL_WIDTH }}>
                <div className="jsx-style-5717c1580c" style={{ height: BZP_WEEK_ROW_HEIGHT + BZP_HEADER_HEIGHT }} />
                {crews.length === 0 && (
                  <div className="jsx-style-b70893f604" >Noch keine Truppen angelegt.</div>
                )}
                {crews.map((crew) => (
                  <div
                    key={crew.id}
                    data-bzp-crew-id={crew.id}
                    className="jsx-style-7e312569c0" style={{ height: crewRowLayouts.get(crew.id).height }}
                  >
                    <span className="jsx-style-87ddcaed19" >{crew.name}</span>
                    <div
                      onPointerDown={(e) => beginRowResize(e, crew.id, crewRowLayouts.get(crew.id).height)}
                      title="Ziehen, um die Zeilenhöhe anzupassen"
                      className="jsx-style-60893a32c5"
                    />
                  </div>
                ))}
              </div>

              {/* Kalender-Bereich */}
              <div ref={calendarViewportRef} data-bzp-calendar-viewport className="jsx-style-9b3bc7d0bc" >
                <div className="jsx-style-314cecaee4" style={{ width: visibleDayCount * dayWidth }}>
                  <div className="jsx-style-f1df10ed62" style={{ height: BZP_WEEK_ROW_HEIGHT }}>
                    <div
                      className="jsx-style-1f4ddff800" style={{ width: visibleDayCount * dayWidth }}
                    >
                      {viewMode === "overview"
                        ? Array.from({ length: BZP_OVERVIEW_WEEKS }, (_, weekIndex) => addDays(rangeStart, weekIndex * 7)).map((monday, weekIndex) => (
                          <div
                            key={weekIndex}
                            className="jsx-style-610218721b" style={{ width: dayWidth * 7 }}
                          >
                            KW {getISOWeekNumber(monday)}
                          </div>
                        ))
                        : viewMode === "week"
                          ? `KW ${getISOWeekNumber(rangeStart)}`
                          : rangeStart.toLocaleDateString("de-DE", { month: "long", year: "numeric" })}
                    </div>
                  </div>
                  <div className="jsx-style-199453fac8" style={{ height: BZP_HEADER_HEIGHT, top: BZP_WEEK_ROW_HEIGHT }}>
                    {days.map((day, i) => {
                      const isMonday = day.getDay() === 1;
                      const isToday = startOfDay(day).getTime() === todayISO;
                      return (
                        <div
                          key={i}
                          className="jsx-style-65846afb8a" style={{ width: dayWidth, color: isWeekendDay(day) ? '#64748b' : '#cbd5e1', borderLeft: isMonday ? '1px solid #334155' : 'none', background: isToday ? 'rgba(2,132,199,0.25)' : 'transparent' }}
                        >
                          {viewMode === "week" && <div>{day.toLocaleDateString("de-DE", { weekday: "short" })}</div>}
                          <div>{String(day.getDate()).padStart(2, '0')}.{String(day.getMonth() + 1).padStart(2, '0')}</div>
                        </div>
                      );
                    })}
                  </div>

                  {crews.map((crew) => (
                    <div
                      key={crew.id}
                      data-bzp-crew-id={crew.id}
                      onDragOver={readOnly ? undefined : (e) => e.preventDefault()}
                      onDrop={readOnly ? undefined : (e) => handleDrop(e, crew.id)}
                      onPointerDown={readOnly ? undefined : (e) => beginRowSelection(e, crew.id)}
                      className="jsx-style-1262d880cf" style={{ height: crewRowLayouts.get(crew.id).height }}
                    >
                      {days.map((day, i) => (
                        <div key={i} className="jsx-style-61d1374601" style={{ width: dayWidth, background: isWeekendDay(day) ? 'rgba(148,163,184,0.06)' : 'transparent', borderLeft: day.getDay() === 1 ? '1px solid #1f2937' : 'none' }} />
                      ))}

                      {selection && selection.crewId === crew.id && (
                        <div className="jsx-style-d1e4a05b61" style={{ left: selection.from * dayWidth, width: (selection.to - selection.from + 1) * dayWidth }} />
                      )}

                      {crewRowLayouts.get(crew.id).entries.map((item) => {
                          const { entry, isPreview, label, left, width, displayWidth, showCaption, captionHeight, top } = item;
                          const barColor = entry.color || '#0284c7';
                          const hasProject = !!entry.expand?.project?.id;
                          const handleWidth = Math.max(4, Math.min(BZP_HANDLE_WIDTH, Math.floor(width / 3)));
                          const entryCursor = hasProject ? 'pointer' : (readOnly ? 'default' : 'grab');
                          return (
                            <div
                              key={entry.id}
                              title={label}
                              className="jsx-style-38d6d935e6" style={{ left, width: displayWidth, height: BZP_ENTRY_HEIGHT + captionHeight, top, background: barColor, boxShadow: isPreview ? '0 0 0 2px #e2e8f0' : 'none' }}
                            >
                              <div
                                className="jsx-style-54af66fb40" style={{ width, height: BZP_ENTRY_HEIGHT, background: barColor }}
                              />
                              {!readOnly && (
                                <div
                                  onPointerDown={(e) => beginEntryDrag(e, entry, 'resize-left')}
                                  className="jsx-style-549396a876" style={{ width: handleWidth }}
                                />
                              )}
                              <div
                                onPointerDown={readOnly ? undefined : (e) => beginEntryDrag(e, entry, 'move')}
                                onClick={() => {
                                  if (!dragMovedRef.current && hasProject) onOpenProject(entry.expand.project.id);
                                }}
                                title={hasProject ? `${label} (klicken zum Öffnen)` : label}
                                className={`jsx-style-3be5850369${readOnly ? '' : ' bzp-entry-drag'}`} style={{ left: readOnly ? 0 : handleWidth, right: readOnly ? 0 : handleWidth, cursor: entryCursor }}
                              >
                                {viewMode !== "week" && (
                                  <span className="jsx-style-f705f671c1" >{label}</span>
                                )}
                              </div>
                              {showCaption && (
                                <span
                                  onPointerDown={readOnly ? undefined : (e) => beginEntryDrag(e, entry, 'move')}
                                  onClick={() => {
                                    if (!dragMovedRef.current && hasProject) onOpenProject(entry.expand.project.id);
                                  }}
                                  title={hasProject ? `${label} (klicken zum Öffnen)` : label}
                                  className={`jsx-style-78bade7248${readOnly ? '' : ' bzp-entry-drag'}`} style={{ top: BZP_ENTRY_HEIGHT, width: displayWidth, minHeight: captionHeight, cursor: entryCursor }}
                                >{label}</span>
                              )}
                              {!readOnly && (
                                <button
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => { e.stopPropagation(); onDeleteEntry(entry.id); }}
                                  title="Einplanung entfernen"
                                  className="jsx-style-a03ee88638" style={{ left: Math.max(BZP_HANDLE_WIDTH, width - BZP_HANDLE_WIDTH - 16), bottom: showCaption ? 'auto' : 0, height: showCaption ? BZP_ENTRY_HEIGHT : undefined }}
                                >
                                  ✕
                                </button>
                              )}
                              {!readOnly && (
                                <div
                                  onPointerDown={(e) => beginEntryDrag(e, entry, 'resize-right')}
                                  className="jsx-style-bad3609447" style={{ left: Math.max(0, width - handleWidth), width: handleWidth }}
                                />
                              )}
                            </div>
                          );
                        })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {freetextPrompt && (
          <div
            onClick={() => setFreetextPrompt(null)}
            className="jsx-style-9b6964673b"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="jsx-style-bd549449ac"
            >
              <h4 className="jsx-style-117664d8d4" >Freitext-Eintrag</h4>
              <input
                type="text"
                autoFocus
                placeholder="z. B. Urlaub, Wartung..."
                value={freetextPrompt.text}
                onChange={(e) => setFreetextPrompt((prev) => ({ ...prev, text: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') submitFreetextPrompt(); if (e.key === 'Escape') { e.stopPropagation(); setFreetextPrompt(null); } }}
                className="mast-input-base jsx-style-0794b0f669"

              />
              <div className="jsx-style-1db654392e" >
                <button onClick={() => setFreetextPrompt(null)} className="jsx-style-6a944b7054" >Abbrechen</button>
                <button onClick={submitFreetextPrompt} className="jsx-style-84b41be2cc" >Anlegen</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
    // Prüfen, ob wir in der Electron-Exe sind
  const isDesktop = typeof window !== 'undefined' && !!window.electron;
  const [updateStatus, setUpdateStatus] = useState(isDesktop ? 'checking' : 'hidden');
  const [version, setVersion] = useState(__APP_VERSION__);
  const [downloadPercent, setDownloadPercent] = useState(0);
  const osmUrl = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
  const satUrl = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  const [isSatellite, setIsSatellite] = useState(false);

  const [projects, setProjects] = useState([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [isOnline, setIsOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  // Zeitpunkt des Offline-Stands, solange die angezeigten Daten aus dem Offline-Speicher stammen.
  const [offlineSnapshotAt, setOfflineSnapshotAt] = useState(null);
  // Netz gemeldet, aber Server nicht erreichbar (unabhängig davon, ob ein Offline-Stand existiert).
  const [serverUnreachable, setServerUnreachable] = useState(false);
  // Zählt jede Rückkehr aus dem Offline-Modus, damit Live-Synchronisierungen neu starten.
  const [reconnectCount, setReconnectCount] = useState(0);
  // „Frisch vom Server“ jeweils an die Benutzer-ID gebunden; erst dann wird der Offline-Stand gespeichert.
  const [projectsFreshFor, setProjectsFreshFor] = useState(null);
  const [sessionVerifiedFor, setSessionVerifiedFor] = useState(null);
  const [rolePermsLoaded, setRolePermsLoaded] = useState(false);
  const [fileFoldersLoaded, setFileFoldersLoaded] = useState(false);
  // Nach dem Wiederverbinden bleibt eine geöffnete Baustelle gesperrt, bis sie frisch geladen ist.
  const [projectResyncPending, setProjectResyncPending] = useState(false);
  const [mode, setMode] = useState("list");
  const [activeTab, setActiveTab] = useState("Allgemein");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const mapRef = useRef(null);
  const sidebarScrollAreaRef = useRef(null);
  const aufmassAddButtonRef = useRef(null);
  const [aufmassMastDialogOpen, setAufmassMastDialogOpen] = useState(false);

  const [selectedProject, setSelectedProject] = useState(null);
  const selectedProjectRef = useRef(null);
  const [selectedPosition, setSelectedPosition] = useState(null);
  const [projectFileEditingIndex, setProjectFileEditingIndex] = useState(null);
  const [projectFileNameDraft, setProjectFileNameDraft] = useState("");
  const [projectFileSavingRename, setProjectFileSavingRename] = useState(false);
  const [fileViewer, setFileViewer] = useState(null);
  const [fileUploadSecurityLevel, setFileUploadSecurityLevel] = useState(1);
  const [fileFolders, setFileFolders] = useState([]);
  const [fileFolderExpansionOverrides, setFileFolderExpansionOverrides] = useState({});
  const [fileFolderPopupOpen, setFileFolderPopupOpen] = useState(false);
  const [newFileFolderName, setNewFileFolderName] = useState("");
  const [newFileFolderLevel, setNewFileFolderLevel] = useState(1);
  const [fileUploadFolderId, setFileUploadFolderId] = useState("");
  const [defaultFileFolderId, setDefaultFileFolderId] = useState("");
  const [downloadFolder, setDownloadFolder] = useState("");
  const [downloadFolderLoading, setDownloadFolderLoading] = useState(false);
  const [downloadFolderError, setDownloadFolderError] = useState("");
  const [downloadFolderPopupOpen, setDownloadFolderPopupOpen] = useState(false);

  useLayoutEffect(() => {
    if (sidebarScrollAreaRef.current) {
      sidebarScrollAreaRef.current.scrollTop = 0;
    }
  }, [mode, selectedProject?.id]);

  /* 🔍 FILTER */
  const [search, setSearch] = useState("");
  const [selectedStatusFilters, setSelectedStatusFilters] = useState([
    "Offen",
    "Geplant",
    "Klärung",
    "Westnetznummer fehlt",
    "In Bearbeitung",
    "Fertig für Abrechnung"
  ]);
  const [selectedTypeFilters, setSelectedTypeFilters] = useState(["Alle"]);
  const [statusFilterOpen, setStatusFilterOpen] = useState(false);
  const [typeFilterOpen, setTypeFilterOpen] = useState(false);
  const statusFilterRef = useRef(null);
  const typeFilterRef = useRef(null);
  const ordersExportTypeFilterRef = useRef(null);
  const ordersExportStatusFilterRef = useRef(null);

  /* 🔎 ADRESSSUCHE FÜR ERSTELLEN */
  const [searchResults, setSearchResults] = useState([]);
  const [searchTimeout, setSearchTimeout] = useState(null);
  const [searchAddress, setSearchAddress] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState("Einstellungen");
  const [changelogOpen, setChangelogOpen] = useState(false);
  const changelogButtonRef = useRef(null);
  const [settingsTypeFilter, setSettingsTypeFilter] = useState("Alle");
  const [settingsSortBy, setSettingsSortBy] = useState("date-desc");
  const [settingsDateFrom, setSettingsDateFrom] = useState(() => getCurrentYearStartDateString());
  const [settingsDateTo, setSettingsDateTo] = useState(() => getTodayDateString());
  const [chartDetailOpen, setChartDetailOpen] = useState(false);
  const [chartDetailTitle, setChartDetailTitle] = useState("");
  const [chartDetailRows, setChartDetailRows] = useState([]);
  const [chartDetailSearch, setChartDetailSearch] = useState("");
  const [chartDetailStatusFilter, setChartDetailStatusFilter] = useState("Alle");
  const [chartDetailTypeFilter, setChartDetailTypeFilter] = useState("Alle");
  const [chartDetailDateFrom, setChartDetailDateFrom] =   useState(() => getCurrentYearStartDateString());
    const [chartDetailDateTo, setChartDetailDateTo] = useState(() => getTodayDateString());
  const [chartDetailSortKey, setChartDetailSortKey] = useState("reportingDate");
  const [chartDetailSortDir, setChartDetailSortDir] = useState("desc");
  const [ordersExportPopupOpen, setOrdersExportPopupOpen] = useState(false);
  const [ordersExportTypeFilter, setOrdersExportTypeFilter] = useState(["Alle"]);
  const [ordersExportStatusFilter, setOrdersExportStatusFilter] = useState(["Alle"]);
  const [ordersExportTypeFilterOpen, setOrdersExportTypeFilterOpen] = useState(false);
  const [ordersExportStatusFilterOpen, setOrdersExportStatusFilterOpen] = useState(false);
  const [ordersExportDateFrom, setOrdersExportDateFrom] = useState(() => getCurrentYearStartDateString());
  const [ordersExportDateTo, setOrdersExportDateTo] = useState(() => getTodayDateString());
  const [ordersExportSelectedFields, setOrdersExportSelectedFields] = useState(() => [...DEFAULT_ORDER_EXPORT_FIELDS]);
  const [proformaReminderDays, setProformaReminderDays] = useState(() => {
    const saved = Number(localStorage.getItem('proforma_reminder_days'));
    return Number.isFinite(saved) && saved > 0 ? saved : 14;
  });
  const [proformaReminderEnabled, setProformaReminderEnabled] = useState(true);
  const [statusReminderEnabled, setStatusReminderEnabled] = useState(true);
  const [settingsChartView, setSettingsChartView] = useState("timeline");
  const [bauzeitenplanOpen, setBauzeitenplanOpen] = useState(false);
  const [winterdienstOpen, setWinterdienstOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [dismissedNotificationKeys, setDismissedNotificationKeys] = useState({});
  const [notificationDismissalsLoadedFor, setNotificationDismissalsLoadedFor] = useState(null);
  const notificationDismissalRecordIdsRef = useRef(new Map());
  const [crews, setCrews] = useState([]);
  const [scheduleEntries, setScheduleEntries] = useState([]);
  const [settingsCompanyLat, setSettingsCompanyLat] = useState(() => {
    const saved = String(localStorage.getItem('settings_company_lat') || '').trim();
    // Migrate previous default to Bundesstrasse 168 in 59909 Bestwig.
    if (!saved || saved === '51.3515') return '51.3622994';
    return saved;
  });
  const [settingsCompanyLng, setSettingsCompanyLng] = useState(() => {
    const saved = String(localStorage.getItem('settings_company_lng') || '').trim();
    // Migrate previous default to Bundesstrasse 168 in 59909 Bestwig.
    if (!saved || saved === '8.2839') return '8.4046718';
    return saved;
  });
  const [settingsClusterEnabled, setSettingsClusterEnabled] = useState(
    () => localStorage.getItem('settings_cluster_enabled') !== 'false'
  );
  const [settingsHeatRadius, setSettingsHeatRadius] = useState(() => {
    const saved = Number(localStorage.getItem('settings_heat_radius'));
    return Number.isFinite(saved) ? Math.min(180, Math.max(18, Math.round(saved))) : 46;
  });
  const [settingsHeatBlur, setSettingsHeatBlur] = useState(() => {
    const saved = Number(localStorage.getItem('settings_heat_blur'));
    return Number.isFinite(saved) ? Math.min(60, Math.max(10, Math.round(saved))) : 26;
  });
  const [settingsGeoOverlayMode, setSettingsGeoOverlayMode] = useState(() => localStorage.getItem('settings_geo_overlay_mode') || 'heat');
  const [settingsGeoCellSizeKm, setSettingsGeoCellSizeKm] = useState(() => {
    const saved = Number(localStorage.getItem('settings_geo_cell_size_km'));
    return Number.isFinite(saved) ? Math.min(25, Math.max(0.1, Number(saved.toFixed(1)))) : 4;
  });
  // Offline-Speicher für Dateien in MB (0 = keine Dateien offline).
  const [offlineStorageMb, setOfflineStorageMb] = useState(() =>
    normalizeOfflineStorageMb(localStorage.getItem('settings_offline_storage_mb')));
  const [offlineStorageInput, setOfflineStorageInput] = useState(() => String(offlineStorageMb));
  // Status, deren Baustellen offline gespeichert werden (Standard: ohne Proforma/Abgerechnet).
  const [offlineStatuses, setOfflineStatuses] = useState(() =>
    normalizeOfflineStatuses(localStorage.getItem('settings_offline_statuses'), STATUS_ORDER));
  const [offlineUsage, setOfflineUsage] = useState(null);
  const [offlineUsageVersion, setOfflineUsageVersion] = useState(0);
  // Der Browser verweigert das Speichern (z. B. Firefox ohne Speicher-Berechtigung).
  const [offlineSaveFailed, setOfflineSaveFailed] = useState(false);
  const offlineSaveWarnedRef = useRef(false);

  const [originalProject, setOriginalProject] = useState(null);
  const formRef = useRef(null);
  const originalProjectRef = useRef(null);
  const activeTabRef = useRef(activeTab);
  const [toastMessages, setToastMessages] = useState([]);
  const toastMessagesRef = useRef([]);
  const toastSequenceRef = useRef(0);
  const latestToastIdRef = useRef(null);
  const toastTimersRef = useRef(new Map());
  const [appDialog, setAppDialog] = useState(null);
  const appDialogResolverRef = useRef(null);
  const [tempFiles, setTempFiles] = useState([]);

  useEffect(() => {
    selectedProjectRef.current = selectedProject;
  }, [selectedProject]);

  useEffect(() => {
    originalProjectRef.current = originalProject;
  }, [originalProject]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const dismissToast = (id) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) window.clearTimeout(timer);
    toastTimersRef.current.delete(id);
    toastMessagesRef.current = toastMessagesRef.current.filter((item) => item.id !== id);
    setToastMessages(toastMessagesRef.current);
    if (latestToastIdRef.current === id) latestToastIdRef.current = null;
  };

  const scheduleToastDismissById = (id, duration) => {
    const previousTimer = toastTimersRef.current.get(id);
    if (previousTimer) window.clearTimeout(previousTimer);
    toastTimersRef.current.delete(id);
    if (duration == null) return;
    const timer = window.setTimeout(() => dismissToast(id), duration);
    toastTimersRef.current.set(id, timer);
  };

  const pushToast = (message, projectId = null, variant = "info", duration = 3500) => {
    const key = `${projectId || ""}:${message}`;
    const existing = toastMessagesRef.current.find((item) => item.key === key);
    if (existing) {
      latestToastIdRef.current = existing.id;
      scheduleToastDismissById(existing.id, duration);
      return existing.id;
    }
    const id = ++toastSequenceRef.current;
    latestToastIdRef.current = id;
    const toastMessage = { id, key, message, projectId, variant };
    toastMessagesRef.current = [...toastMessagesRef.current, toastMessage];
    setToastMessages(toastMessagesRef.current);
    scheduleToastDismissById(id, duration);
    return id;
  };

  const setToast = (message) => {
    if (message == null) {
      toastTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      toastTimersRef.current.clear();
      toastMessagesRef.current = [];
      setToastMessages([]);
      latestToastIdRef.current = null;
      return;
    }
    pushToast(message);
  };

  const setProjectToast = (message, projectId) => {
    pushToast(message, projectId || null);
  };

  const scheduleToastDismiss = (duration) => {
    const id = latestToastIdRef.current;
    if (id == null) return;
    latestToastIdRef.current = null;
    scheduleToastDismissById(id, duration);
  };

  const setAlertToast = ({ show, message }) => {
    if (show) {
      pushToast(message, null, "alert");
      scheduleToastDismiss(6000);
    }
  };

  const showAppMessage = (message, title = "Hinweis") => {
    setAppDialog({ title, message, requiresConfirmation: false });
  };

  const requestAppConfirmation = (message, title = "Bitte bestätigen", relatedProjectId = null) => new Promise((resolve) => {
    appDialogResolverRef.current = resolve;
    setAppDialog({ title, message, requiresConfirmation: true, relatedProjectId });
  });

  const closeAppDialog = (confirmed = false) => {
    const resolve = appDialogResolverRef.current;
    appDialogResolverRef.current = null;
    setAppDialog(null);
    resolve?.(confirmed);
  };

  const closeAppWindows = () => {
    setAufmassMastDialogOpen(false);
    setSettingsOpen(false);
    setChangelogOpen(false);
    setChartDetailOpen(false);
    setOrdersExportPopupOpen(false);
    setOrdersExportTypeFilterOpen(false);
    setOrdersExportStatusFilterOpen(false);
    setBauzeitenplanOpen(false);
    setWinterdienstOpen(false);
    setNotificationsOpen(false);
    setFileViewer(null);
    setFileFolderPopupOpen(false);
    setDownloadFolderPopupOpen(false);
    setStatusFilterOpen(false);
    setTypeFilterOpen(false);
    closeAppDialog(false);
    setToast(null);
  };

  const leuchtenOptionen = [
    "Trilux Cuvia",
    "Trilux 9701",
    "Trilux 9821"
  ];
  const STATUS_FILTER_OPTIONS = [
    { value: "Alle", label: "Alle" },
    { value: "Offen", label: "Offen" },
    { value: "Geplant", label: "Geplant" },
    { value: "Klärung", label: "Klärung" },
    { value: "Westnetznummer fehlt", label: "Westnetznummer fehlt" },
    { value: "In Bearbeitung", label: "In Bearbeitung" },
    { value: "Fertig für Abrechnung", label: "Fertig für Abrechnung" },
    { value: "Proforma Müller", label: "Proforma Müller" },
    { value: "Proforma HSW", label: "Proforma HSW" },
    { value: "Proforma WN", label: "Proforma WN" },
    { value: "Abgerechnet", label: "Abgerechnet" }
  ];
  const UNBILLED_STATUS_VALUES = ["Offen", "Geplant", "Klärung", "Westnetznummer fehlt", "In Bearbeitung", "Fertig für Abrechnung"];
  const TYPE_FILTER_OPTIONS = [
    { value: "Alle", label: "Alle" },
    { value: "Konzept", label: "Konzept" },
    { value: "Anfahrschaden", label: "Anfahrschaden" },
    { value: "Störung", label: "Störung" },
    { value: "LK-Tausch", label: "LK-Tausch" },
    { value: "Sonstiges", label: "Sonstiges" }
  ];

  const emptyForm = {
    name: "",
    address: "",
    westnetz: "",
    type: "Konzept",
    status: "Offen",
    statuses: ["Offen"],
    pgk: "",
    notes: "",
    masten: [],
    aufmass: {
      allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN },
      masten: []
    },
    log: [],
    ab_hsw: "AB",
    ab_mueller: "AB"
  };

  const [form, setForm] = useState(emptyForm);
  const [showAnfahrschadenPositionen, setShowAnfahrschadenPositionen] = useState(true);

  useEffect(() => {
    formRef.current = form;
  }, [form]);

  const tabs = [
    "Allgemein",
    "Dateien",
    "Protokoll",
    "Masten",
    "Aufmaß",
    "Abrechnung",
    "Vorlage"
  ];

  const notesRef = React.useRef(null);

const [user, setUser] = useState(pb.authStore.model);
const [loginEmail, setLoginEmail] = useState("");
const [loginPass, setLoginPass] = useState("");
const [registerMode, setRegisterMode] = useState(false);
const [passwordResetMode, setPasswordResetMode] = useState(false);
const [loginTipIndex, setLoginTipIndex] = useState(0);
const [loginPass2, setLoginPass2] = useState("");
const [loginNotice, setLoginNotice] = useState(null);
const [currentPassword, setCurrentPassword] = useState("");
const [newPassword, setNewPassword] = useState("");
const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
const [passwordChangeNotice, setPasswordChangeNotice] = useState(null);
const [rolePerms, setRolePerms] = useState({});
const [darkMode, setDarkMode] = useState(() => localStorage.getItem("baustellen_dark_mode") === "1");
const [tooltipsEnabled, setTooltipsEnabled] = useState(true);

const validateSession = () => {
  // In der PWA wird eine gespeicherte (auch abgelaufene) Sitzung nur verworfen, wenn der Server sie
  // ausdrücklich ablehnt. Bei Netzwerkfehlern bleibt sie erhalten, damit der Offline-Stand lesbar bleibt.
  if (!pb.authStore.model?.id || (!pb.authStore.isValid && !canUseOfflineMode())) {
    pb.authStore.clear();
    setUser(null);
    return;
  }
  if (canUseOfflineMode() && navigator.onLine === false) return;

  pb.collection('users').authRefresh()
    .then(() => {
      setUser(pb.authStore.model);
      setSessionVerifiedFor(pb.authStore.model?.id || null);
    })
    .catch((error) => {
      if ([400, 401, 403].includes(error?.status)) {
        pb.authStore.clear();
        setUser(null);
      }
    });
};

useEffect(() => {
  validateSession();
}, []);

useEffect(() => {
  // Die Sitzung prüft der Wiederverbindungs-Effekt (connectionOffline).
  const handleOnline = () => setIsOnline(true);
  const handleOffline = () => setIsOnline(false);
  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  return () => {
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
  };
}, []);

useEffect(() => {
  document.documentElement.classList.toggle("dark-mode", darkMode);
  localStorage.setItem("baustellen_dark_mode", darkMode ? "1" : "0");
}, [darkMode]);

useEffect(() => {
  if (user) return undefined;
  const timer = window.setInterval(() => {
    setLoginTipIndex((current) => (current + 1) % LOGIN_TIPS.length);
  }, LOGIN_TIP_INTERVAL_MS);
  return () => window.clearInterval(timer);
}, [user]);

const rolePermsListRef = useRef([]);
const applyRolePermsList = (list) => {
  rolePermsListRef.current = list;
  setRolePerms(Object.fromEntries(list.flatMap((role) => [[role.id, role], [role.role, role]])));
};

const loadRolePerms = async () => {
  try {
    const list = await pb.collection("role_permissions").getFullList({ requestKey: null });
    applyRolePermsList(list);
    setRolePermsLoaded(true);
  } catch (err) {
    if (canUseOfflineMode() && isNetworkError(err)) {
      setServerUnreachable(true);
      const snapshot = await loadOfflineSnapshot(pb.authStore.model?.id);
      if (snapshot) applyRolePermsList(snapshot.rolePermissions);
      return;
    }
    console.error("Berechtigungen konnten nicht geladen werden:", err);
  }
};

useEffect(() => {
  if (user) loadRolePerms();
}, [user?.id, reconnectCount]);

useEffect(() => {
  const userId = user?.id;
  let active = true;
  let loaded = false;
  let unsubscribe;
  const collection = pb.collection("notification_dismissals");
  const realtimeEventsDuringLoad = new Map();

  notificationDismissalRecordIdsRef.current = new Map();
  setDismissedNotificationKeys({});
  setNotificationDismissalsLoadedFor(null);
  if (!userId) return undefined;

  const applyRealtimeEvent = (event) => {
    const record = event?.record;
    if (!record || record.user !== userId) return;
    const key = record.notification_key;
    if (!key) return;

    const eventValue = event.action === "delete"
      ? null
      : { id: record.id, dismissedAt: Number(record.dismissed_at) };
    if (!loaded) realtimeEventsDuringLoad.set(key, eventValue);

    if (eventValue) {
      notificationDismissalRecordIdsRef.current.set(key, eventValue.id);
      setDismissedNotificationKeys((previous) => ({ ...previous, [key]: eventValue.dismissedAt }));
    } else {
      notificationDismissalRecordIdsRef.current.delete(key);
      setDismissedNotificationKeys((previous) => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
    }
  };

  const loadDismissals = async () => {
    try {
      try {
        unsubscribe = await collection.subscribe("*", applyRealtimeEvent);
        if (!active) {
          unsubscribe();
          return;
        }
      } catch (error) {
        if (!active) return;
        console.error("Live-Synchronisierung der Benachrichtigungen fehlgeschlagen:", error);
        if (!isNetworkError(error)) setToast("Live-Synchronisierung der Benachrichtigungen fehlgeschlagen");
      }

      const records = await collection.getFullList({
        filter: `user = "${userId}"`,
        requestKey: null
      });
      if (!active) return;

      const loadedIds = new Map();
      const loadedKeys = {};
      records.forEach((record) => {
        loadedIds.set(record.notification_key, record.id);
        loadedKeys[record.notification_key] = Number(record.dismissed_at);
      });
      realtimeEventsDuringLoad.forEach((eventValue, key) => {
        if (eventValue) {
          loadedIds.set(key, eventValue.id);
          loadedKeys[key] = eventValue.dismissedAt;
        } else {
          loadedIds.delete(key);
          delete loadedKeys[key];
        }
      });
      notificationDismissalRecordIdsRef.current = loadedIds;
      loaded = true;
      setDismissedNotificationKeys(loadedKeys);
      setNotificationDismissalsLoadedFor(userId);
    } catch (error) {
      if (!active) return;
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = undefined;
      }
      console.error("Benachrichtigungen konnten nicht synchronisiert werden:", error);
      if (!isNetworkError(error)) setToast("Benachrichtigungen konnten nicht synchronisiert werden");
    }
  };

  loadDismissals();
  return () => {
    active = false;
    if (unsubscribe) unsubscribe();
  };
}, [user?.id, reconnectCount]);

const assignedRoles = (user?.roles || []).map((id) => rolePerms[id]).filter(Boolean);
const effectiveSecurityLevel = getEffectiveSecurityLevel(assignedRoles);
const allowedFileSecurityLevels = getAllowedFileSecurityLevels(assignedRoles);
const visibleFileFolders = fileFolders.filter(
  (folder) => Number(folder.securityLevel) <= effectiveSecurityLevel
);
const getUserVisibleProjectFiles = (project) =>
  getVisibleProjectFiles(project, effectiveSecurityLevel).filter((fileName) => {
    const folderId = getFileFolderId(project, fileName);
    if (!folderId) return true;
    const folder = fileFolders.find((item) => item.id === folderId);
    return !folder || Number(folder.securityLevel) <= effectiveSecurityLevel;
  });

// Standard-Ordner für Uploads: pro Nutzer lokal gespeichert und nur gültig,
// solange der Ordner für die eigene Sicherheitsstufe sichtbar ist.
const getDefaultFileFolderStorageKey = (userId) => `baustellen_default_file_folder_${userId}`;
const effectiveDefaultFileFolderId = visibleFileFolders.some((folder) => folder.id === defaultFileFolderId)
  ? defaultFileFolderId
  : "";

useEffect(() => {
  let stored = "";
  if (user?.id) {
    try {
      stored = localStorage.getItem(getDefaultFileFolderStorageKey(user.id)) || "";
    } catch {
      stored = "";
    }
  }
  setDefaultFileFolderId(stored);
}, [user?.id]);

const saveDefaultFileFolder = (folderId) => {
  if (!user?.id) return;
  const nextId = visibleFileFolders.some((folder) => folder.id === folderId) ? folderId : "";
  setDefaultFileFolderId(nextId);
  try {
    if (nextId) localStorage.setItem(getDefaultFileFolderStorageKey(user.id), nextId);
    else localStorage.removeItem(getDefaultFileFolderStorageKey(user.id));
    setToast("Standard-Ordner gespeichert.");
    scheduleToastDismiss(2000);
  } catch (error) {
    console.error("Standard-Ordner konnte nicht gespeichert werden:", error);
    setToast("❌ Standard-Ordner konnte nicht gespeichert werden.");
    scheduleToastDismiss(3000);
  }
};

// Neuer bzw. gerade geladener Standard-Ordner wird als Upload-Ordner vorausgewählt.
useEffect(() => {
  setFileUploadFolderId(effectiveDefaultFileFolderId);
}, [effectiveDefaultFileFolderId]);

useEffect(() => {
  if (fileUploadFolderId && !visibleFileFolders.some((folder) => folder.id === fileUploadFolderId)) {
    setFileUploadFolderId(effectiveDefaultFileFolderId);
  }
}, [effectiveSecurityLevel, fileFolders, fileUploadFolderId, effectiveDefaultFileFolderId]);

useEffect(() => {
  const configured = Number(user?.defaultFileSecurityLevel);
  setFileUploadSecurityLevel(
    Number.isFinite(configured) && configured > 0
      ? Math.min(Math.round(configured), effectiveSecurityLevel)
      : effectiveSecurityLevel
  );
}, [user?.id, user?.defaultFileSecurityLevel, effectiveSecurityLevel]);

const hasAdminRole = assignedRoles.some((role) => role.role === "admin");
const connectionOffline = canUseOfflineMode() && (!isOnline || serverUnreachable);
const isOfflineReadOnly = connectionOffline || projectResyncPending;
const wasConnectionOfflineRef = useRef(connectionOffline);
useEffect(() => {
  const wasOffline = wasConnectionOfflineRef.current;
  wasConnectionOfflineRef.current = connectionOffline;
  if (connectionOffline) {
    // Alles, was vor dem Verbindungsverlust geladen wurde, gilt nicht mehr als frisch.
    setProjectsFreshFor(null);
    setSessionVerifiedFor(null);
    setRolePermsLoaded(false);
    setFileFoldersLoaded(false);
    setProjectResyncPending(true);
    return;
  }
  if (wasOffline) {
    // Wiederverbunden: Sitzung/Rollen prüfen und alle Lade- und Live-Effekte neu starten.
    validateSession();
    setReconnectCount((count) => count + 1);
  }
}, [connectionOffline]);

// Eine während des Offline-Modus geöffnete Baustelle frisch laden, bevor Schreibrechte zurückkommen.
useEffect(() => {
  if (!projectResyncPending || connectionOffline) return undefined;
  const current = selectedProjectRef.current;
  if (mode !== "detail" || !current?.id) {
    setProjectResyncPending(false);
    return undefined;
  }
  let cancelled = false;
  pb.collection("projects").getOne(current.id, { requestKey: null })
    .then((record) => {
      if (cancelled) return;
      const currentTab = activeTabRef.current;
      openProject(record);
      setActiveTab(currentTab);
      setProjectResyncPending(false);
    })
    .catch((error) => {
      if (cancelled) return;
      if (isNetworkError(error)) {
        setServerUnreachable(true);
        return;
      }
      // Gelöscht oder nicht mehr sichtbar: Baustelle schließen.
      setSelectedProject(null);
      setOriginalProject(null);
      setForm(emptyForm);
      setMode("list");
      setProjectResyncPending(false);
    });
  return () => { cancelled = true; };
}, [projectResyncPending, connectionOffline]);
const can = (permission) => {
  if (isOfflineReadOnly && OFFLINE_BLOCKED_PERMISSIONS.has(permission)) return false;
  if (hasAdminRole) return true;
  if (permission === "manageUsers") return false;
  return assignedRoles.some((role) => !!role[permission]);
};
const parseVisibleStatuses = (role) => {
  let list = role?.visibleStatuses;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = null; }
  }
  return Array.isArray(list) ? list : [];
};
const allowedStatuses = (() => {
  if (hasAdminRole || assignedRoles.length === 0) return null;
  const lists = assignedRoles.map(parseVisibleStatuses);
  if (lists.some((list) => list.length === 0)) return null;
  return new Set(lists.flat());
})();
const canViewTab = (tab) => (TAB_LEVELS[tab] ? can(TAB_LEVELS[tab].viewKey) : can(TAB_BOOL_KEYS[tab]));
const canEditTab = (tab) => !!TAB_LEVELS[tab] && can(TAB_LEVELS[tab].viewKey) && can(TAB_LEVELS[tab].editKey);
const isRestrictedUser = !hasAdminRole
  && (assignedRoles.length === 0 || assignedRoles.every((role) => !!role.onlyAssignedProjects));
const canEditAnyProjectTab = ["Allgemein", "Dateien", "Masten", "Aufmaß", "Abrechnung"].some(canEditTab);
const visibleTabs = tabs.filter(canViewTab);

// Offline-Speicher (nur Web/PWA): sichtbare Baustellen und deren sichtbare Dateien.
// Gespeichert wird nur, was seit der letzten (Wieder-)Verbindung für genau diesen Nutzer frisch geladen wurde.
const offlineDataFresh = canUseOfflineMode() && !connectionOffline && !!user?.id
  && projectsFreshFor === user.id && sessionVerifiedFor === user.id
  && rolePermsLoaded && fileFoldersLoaded;
const offlineProjects = offlineDataFresh
  ? selectOfflineProjects(projects, allowedStatuses, getProjectStatuses, new Set(offlineStatuses))
  : null;
const offlineFileUrls = offlineProjects
  ? buildOfflineFileUrls(
    canViewTab("Dateien") ? offlineProjects : [],
    getUserVisibleProjectFiles,
    (project, fileName) => pb.files.getURL(project, fileName)
  )
  : null;
const offlineFileSignature = offlineFileUrls ? offlineFileUrls.join("\n") : null;
const offlineFileUrlsRef = useRef([]);
offlineFileUrlsRef.current = offlineFileUrls || [];

useEffect(() => {
  if (!offlineProjects) return undefined;
  const timer = window.setTimeout(() => {
    saveOfflineSnapshot({
      userId: user.id,
      projects: offlineProjects,
      rolePermissions: rolePermsListRef.current,
      fileFolders
    })
      .then(() => {
        setOfflineSaveFailed(false);
        setOfflineUsageVersion((version) => version + 1);
      })
      .catch((error) => {
        console.warn("Offline-Daten konnten nicht gespeichert werden:", error);
        setOfflineSaveFailed(true);
        if (!offlineSaveWarnedRef.current) {
          offlineSaveWarnedRef.current = true;
          setToast("Offline-Modus nicht verfügbar: Der Browser erlaubt kein Speichern für diese Seite.");
        }
      });
  }, 1500);
  return () => window.clearTimeout(timer);
}, [offlineDataFresh, projects, rolePerms, fileFolders, allowedStatuses ? [...allowedStatuses].join("|") : "", offlineStatuses.join("|")]);

useEffect(() => {
  if (offlineFileSignature === null) return undefined;
  let cancelled = false;
  let token = "";
  let tokenFetchedAt = 0;
  const resolveDownloadUrl = async (url) => {
    // Datei-Token sind nur kurz gültig, daher regelmäßig erneuern.
    if (!token || Date.now() - tokenFetchedAt > 60000) {
      token = await pb.files.getToken().catch(() => "");
      tokenFetchedAt = Date.now();
    }
    return token ? `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}` : url;
  };
  const timer = window.setTimeout(async () => {
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    try {
      const maxTotalBytes = offlineStorageMb * MB;
      const result = await syncOfflineFiles({
        urls: offlineFileUrlsRef.current,
        resolveDownloadUrl,
        isCancelled: () => cancelled,
        maxTotalBytes,
        maxFileBytes: Math.min(OFFLINE_MAX_FILE_BYTES, maxTotalBytes)
      });
      if (result.skipped) console.info("Offline-Dateien: übersprungen", result);
    } catch (error) {
      console.warn("Offline-Dateien konnten nicht abgeglichen werden:", error);
      if (!isNetworkError(error)) setOfflineSaveFailed(true);
    } finally {
      setOfflineUsageVersion((version) => version + 1);
    }
  }, 3000);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}, [offlineFileSignature, offlineStorageMb]);

// Belegung des Offline-Speichers für die Einstellungen (nur solange der Dialog offen ist).
useEffect(() => {
  if (!settingsOpen || !user?.id || !canUseOfflineMode()) return undefined;
  let active = true;
  getOfflineStorageUsage(user.id)
    .then((usage) => { if (active) setOfflineUsage(usage); })
    .catch((error) => console.warn("Offline-Speicher konnte nicht ausgelesen werden:", error));
  return () => { active = false; };
}, [settingsOpen, user?.id, offlineUsageVersion]);

const commitOfflineStorageInput = () => {
  const next = normalizeOfflineStorageMb(offlineStorageInput, offlineStorageMb);
  setOfflineStorageMb(next);
  setOfflineStorageInput(String(next));
};

const formatStorageMb = (bytes) => `${(bytes / MB).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
const offlineStorageStatus = !offlineUsage
  ? "Wird ermittelt …"
  : [
    offlineStorageMb === 0
      ? "Keine Dateien offline"
      : `Belegt ${formatStorageMb(offlineUsage.bytes)} von ${offlineStorageMb} MB · ${offlineUsage.files} ${offlineUsage.files === 1 ? "Datei" : "Dateien"}`,
    offlineUsage.savedAt
      ? `${offlineUsage.projects} ${offlineUsage.projects === 1 ? "Baustelle" : "Baustellen"} offline, Stand ${new Date(offlineUsage.savedAt).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}`
      : "Noch keine Baustellen offline gespeichert"
  ].join(" · ");

useEffect(() => {
  // Ohne angemeldeten Nutzer keine Baustellendaten auf dem Gerät behalten.
  // Bei jedem Nutzerwechsel gilt nichts vom vorherigen Konto als frisch.
  setProjectsFreshFor(null);
  setRolePermsLoaded(false);
  setFileFoldersLoaded(false);
  if (!user?.id) {
    setProjects([]);
    setOfflineSnapshotAt(null);
    setServerUnreachable(false);
    if (canUseOfflineMode()) clearOfflineData();
  }
}, [user?.id]);

const guardBzp = (fn) => (...args) => {
  if (!can("editBauzeitenplan")) {
    setToast("Keine Berechtigung zum Bearbeiten des Bauzeitenplans");
    scheduleToastDismiss(2500);
    return undefined;
  }
  return fn(...args);
};
const activeTabLocked = (mode === "create" && isOfflineReadOnly)
  || (mode === "detail" && ["Allgemein", "Masten", "Aufmaß", "Abrechnung"].includes(activeTab) && !canEditTab(activeTab));
// Gemeinsamer Schutz für Schreibpfade, die nicht über Berechtigungen gesperrt sind.
const blockWhenOffline = () => {
  if (!isOfflineReadOnly) return false;
  setToast("Offline – Änderungen sind erst wieder mit Internetverbindung möglich.");
  scheduleToastDismiss(2500);
  return true;
};
const canEditSharedMastData = mode === "create" || (canEditTab("Aufmaß") && canEditTab("Masten"));

useEffect(() => {
  if (user && visibleTabs.length > 0 && !visibleTabs.includes(activeTab)) {
    setActiveTab(visibleTabs[0]);
  }
}, [user, rolePerms, activeTab]);

useEffect(() => {
  setAufmassMastDialogOpen(false);
}, [activeTab, mode, selectedProject?.id]);

const updateMast = (index, field, value) => {
  setForm(prev => {
    const newMasten = [...(prev.masten || [])];
    if (!newMasten[index]) return prev;
    newMasten[index] = { ...newMasten[index], [field]: value };
    return { ...prev, masten: newMasten };
  });
};

const findOriginalIndexByMast = (list = [], mast) => {
  if (!Array.isArray(list)) return -1;
  if (mast?.id) {
    const byId = list.findIndex(item => item?.id === mast.id);
    if (byId !== -1) return byId;
  }

  // Fallback fuer alte Datensaetze ohne id.
  return list.findIndex(item => item === mast);
};

const [aufmassRefreshKey, setAufmassRefreshKey] = React.useState(0);

const generiereAufmassDaten = (masten) => {
  if (!masten) return [];

  return normalizeMastLabels(masten).map((m) => {
    return {
      ...m, // Kopiert alle vorhandenen Felder (wie aktion, leuchten etc.)

      // MAPPING DER HÖHEN
      // Wenn lphNeu vorhanden ist, nimm das, sonst lphAlt
      lichtpunkthoehe: m.aktion === "Demontage" ? (m.lphAlt || "") : (m.lphNeu || m.lphAlt || ""),
      lichtpunkthoeheNeu: m.lphNeu || "",

      // MAPPING DER TYPEN (Falls du die auch im Aufmaß brauchst)
      mastTyp: m.mastTypNeu || m.mastTypAlt || "",

      // Restliche Felder
      aktion: m.aktion || "Montage",
      aufmassKabel: m.aufmassKabel || "",
      aufmassKabelErw: m.aufmassKabelErw || "",
      aufmassMuffen: m.aufmassMuffen || "",
      kabelanschlussAend: m.kabelanschlussAend || "",
      kabelanschlussAbr: m.kabelanschlussAbr || "",
      handarbeitStd: m.handarbeitStd || "",
      aufmassNotiz: m.aufmassNotiz || "",
      montageTyp: m.montageTyp || "Fundament",
      demontageTyp: m.demontageTyp || "Fundament",
      tauschDemoTyp: m.tauschDemoTyp || "Fundament",
      tauschMontageTyp: m.tauschMontageTyp || "Fundament",
      oberflaeche: normalizeSurfaceType(m.oberflaeche || "Grass"),
      oberflaecheX: m.oberflaecheX || "",
      oberflaecheY: m.oberflaecheY || "",
      oberflaechenExtra: normalizeExtraSurfaces(m.oberflaechenExtra),
      sondersacheRinnenflussX: m.sondersacheRinnenflussX || "",
      sondersacheRinnenflussY: m.sondersacheRinnenflussY || "",
      sondersacheRinnenfluss: m.sondersacheRinnenfluss || (calculateArea(m.sondersacheRinnenflussX, m.sondersacheRinnenflussY) > 0 ? String(calculateArea(m.sondersacheRinnenflussX, m.sondersacheRinnenflussY)) : ""),
      sondersacheMuellerRasenkante: m.sondersacheMuellerRasenkante || "",
      sondersacheMuellerBordstein: m.sondersacheMuellerBordstein || "",
      sondersacheMuellerRinnenflussX: m.sondersacheMuellerRinnenflussX || "",
      sondersacheMuellerRinnenflussY: m.sondersacheMuellerRinnenflussY || "",
      sondersacheMuellerRinnenfluss: m.sondersacheMuellerRinnenfluss || (calculateArea(m.sondersacheMuellerRinnenflussX, m.sondersacheMuellerRinnenflussY) > 0 ? String(calculateArea(m.sondersacheMuellerRinnenflussX, m.sondersacheMuellerRinnenflussY)) : ""),
      mastTypAlt: m.mastTypAlt || "",
      mastTypNeu: m.mastTypNeu || "",
      grabenTiefeBreite: m.grabenTiefeBreite || "",
      grabenKabelverlegen: m.grabenKabelverlegen || "",
      grabenKabelverlegenErw: m.grabenKabelverlegenErw || "",
      muffenMontierenErw: m.muffenMontierenErw || "",
      bodenraketeAns: m.bodenraketeAns || "",
      oberflaecheGraben: normalizeSurfaceType(m.oberflaecheGraben || "Grass"),
      grabenOberflaechenAns: migrateGrabenSurfaces(m.grabenOberflaechenAns, m.oberflaecheGraben, m.grabenTiefeBreite),
      montagegrube: m.montagegrube || "",
      montagegrubeOberflaechenAns: normalizeExtraSurfaces(m.montagegrubeOberflaechenAns),
      endmuffenAns: m.endmuffenAns || "",
      montagegrubeDemo: m.montagegrubeDemo || "",
      montagegrubeOberflaechenAbr: normalizeExtraSurfaces(m.montagegrubeOberflaechenAbr),
      endmuffenDemo: m.endmuffenDemo || "",
      montagegrubeTausch: m.montagegrubeTausch || "",
      montagegrubeOberflaechenAend: normalizeExtraSurfaces(m.montagegrubeOberflaechenAend),
      endmuffenTausch: m.endmuffenTausch || "",
      muffenDemoMontage: m.muffenDemoMontage || "",
      grabenTiefeBreiteDemo: m.grabenTiefeBreiteDemo || "",
      grabenKabelverlegenDemo: m.grabenKabelverlegenDemo || "",
      bodenraketeAbr: m.bodenraketeAbr || "",
      oberflaecheGrabenDemo: normalizeSurfaceType(m.oberflaecheGrabenDemo || "Grass"),
      grabenOberflaechenAbr: migrateGrabenSurfaces(m.grabenOberflaechenAbr, m.oberflaecheGrabenDemo, m.grabenTiefeBreiteDemo),
      grabenTiefeBreiteTausch: m.grabenTiefeBreiteTausch || "",
      grabenKabelverlegenTausch: m.grabenKabelverlegenTausch || "",
      bodenraketeAend: m.bodenraketeAend || "",
      oberflaecheGrabenTausch: normalizeSurfaceType(m.oberflaecheGrabenTausch || "Grass"),
      grabenOberflaechenAend: migrateGrabenSurfaces(m.grabenOberflaechenAend, m.oberflaecheGrabenTausch, m.grabenTiefeBreiteTausch),
      lkMontieren: m.lkMontieren || "",
      lkDemontieren: m.lkDemontieren || "",
      lkTauschen: m.lkTauschen || "",
      sikaMontieren: m.sikaMontieren || "",
      sikaDemontieren: m.sikaDemontieren || "",
      sikaTauschen: m.sikaTauschen || "",
      auslegerMontieren: m.auslegerMontieren || "",
      auslegerDemontieren: m.auslegerDemontieren || "",
      auslegerTauschen: m.auslegerTauschen || "",
      steckdosenanschlussMontieren: m.steckdosenanschlussMontieren || "",
      steckdosenanschlussDemontieren: m.steckdosenanschlussDemontieren || ""
    };
  });
};

const resetAufmassVonMasten = async () => {
  if (!await requestAppConfirmation("Wirklich alles zurücksetzen?", "Aufmaß zurücksetzen?", selectedProject?.id || null)) return;

  setForm(prev => ({
    ...prev,
    aufmass: {
      ...prev.aufmass,
      // Hier nutzen wir EXAKT die gleiche Funktion wie im useEffect
      masten: generiereAufmassDaten(prev.masten)
    }
  }));

  setAufmassRefreshKey(prev => prev + 1);
  console.log("✅ Aufmaß wurde komplett neu generiert.");
};

const addBatchMasten = async (neueMasten, fromAufmass) => {
  if (fromAufmass && !canEditSharedMastData) {
    setAlertToast({ show: true, message: "Zum Hinzufügen sind Bearbeitungsrechte für Aufmaß und Masten erforderlich." });
    return false;
  }
  const existing = [...(form.masten || []), ...(fromAufmass ? (form.aufmass?.masten || []) : [])];
  const seen = new Set(existing.map((mast) => parseMastLabel(mast?.mastLabel).number));
  const duplicates = new Set();
  neueMasten.forEach((mast) => {
    const number = parseMastLabel(mast.mastLabel).number;
    if (seen.has(number)) duplicates.add(number);
    seen.add(number);
  });
  if (duplicates.size) {
    const duplicateList = [...duplicates].sort((a, b) => a - b).join(", ");
    const message = duplicates.size === 1
      ? `Für Mast ${duplicateList} existiert bereits ein Eintrag. Möchtest du ihn trotzdem hinzufügen? Er wird dann als ${duplicateList}a, ${duplicateList}b usw. angelegt.`
      : `Für die Masten ${duplicateList} existieren bereits Einträge. Möchtest du sie trotzdem hinzufügen? Sie werden dann mit a/b-Suffixen angelegt.`;
    if (!await requestAppConfirmation(message, "Doppelte Mastnummern", selectedProject?.id || null)) return false;
  }
  setForm((prev) => {
    if (!fromAufmass) return { ...prev, masten: normalizeMastLabels([...(prev.masten || []), ...neueMasten]) };
    const aufmass = prev.aufmass || DEFAULT_AUFMASS;
    const updated = addAufmassMasten(prev.masten || [], aufmass.masten || [], neueMasten, generiereAufmassDaten);
    return { ...prev, masten: updated.masten, aufmass: { ...aufmass, masten: updated.aufmassMasten } };
  });
  setToast(`✅ ${neueMasten.length} ${neueMasten.length === 1 ? "Mast" : "Masten"} hinzugefügt`);
  scheduleToastDismiss(2500);
  if (fromAufmass) {
    setAufmassMastDialogOpen(false);
    aufmassAddButtonRef.current?.focus();
  }
  return true;
};

const addLeuchte = (mastIndex) => {
  setForm(prev => {
    const newMasten = [...(prev.masten || [])];
    if (!newMasten[mastIndex]) return prev;
    if (!newMasten[mastIndex].leuchten) {
      newMasten[mastIndex].leuchten = [];
    }
    newMasten[mastIndex].leuchten = [...newMasten[mastIndex].leuchten, { typ: "", lumen: 0, grad: 0, anzahl: 1 }];
    return { ...prev, masten: newMasten };
  });
};

const updateLeuchte = (mastIndex, leuchtenIndex, field, value) => {
  setForm(prev => {
    const newMasten = [...(prev.masten || [])];
    if (!newMasten[mastIndex]?.leuchten?.[leuchtenIndex]) return prev;

    const newLeuchten = [...newMasten[mastIndex].leuchten];
    newLeuchten[leuchtenIndex] = { ...newLeuchten[leuchtenIndex], [field]: value };

    // Automatisches Lumen-Update (deine Logik)
    if (field === 'typ') {
      if (value === "Trilux Cuvia") newLeuchten[leuchtenIndex].lumen = 2600;
      if (value === "Trilux 9701") newLeuchten[leuchtenIndex].lumen = 4600;
      if (value === "Trilux 9821") newLeuchten[leuchtenIndex].lumen = 2600;
    }

    newMasten[mastIndex] = { ...newMasten[mastIndex], leuchten: newLeuchten };
    return { ...prev, masten: newMasten };
  });
};

const markFilesWithSecurityLevel = (files, level = fileUploadSecurityLevel) =>
  files.map((file) => {
    const safeLevel = Math.min(Math.max(1, Math.round(Number(level) || 1)), effectiveSecurityLevel);
    try {
      Object.defineProperty(file, "securityLevel", {
        configurable: true,
        value: safeLevel
      });
    } catch {
      file.securityLevel = safeLevel;
    }
    return file;
  });

const buildNextFileSecurityLevels = (project, newNames = [], fallbackLevel = fileUploadSecurityLevel) => {
  const levels = parseFileSecurityLevels(project?.fileSecurityLevels);
  newNames.forEach((fileName) => {
    if (!levels[fileName]) {
      levels[fileName] = Math.min(Math.max(1, Math.round(Number(fallbackLevel) || 1)), effectiveSecurityLevel);
    }
  });
  Object.keys(levels).forEach((fileName) => {
    if (!(project?.files || []).includes(fileName)) delete levels[fileName];
  });
  return levels;
};

const markFilesWithFolder = (files, folderId = fileUploadFolderId) =>
  files.map((file) => {
    Object.defineProperty(file, "folderId", {
      configurable: true,
      value: visibleFileFolders.some((folder) => folder.id === folderId) ? folderId : ""
    });
    return file;
  });

const buildNextFileFolders = (project, newNames = []) => {
  const folders = parseFileFolders(project?.fileFolders);
  newNames.forEach((fileName) => {
    if (!folders[fileName]) folders[fileName] = "";
  });
  Object.keys(folders).forEach((fileName) => {
    if (!(project?.files || []).includes(fileName)) delete folders[fileName];
  });
  return folders;
};

const uploadProjectFiles = async (project, files) => {
  if (blockWhenOffline()) throw new Error("Offline – Upload nicht möglich.");
  const previousFiles = project?.files || [];
  const formData = new FormData();
  files.forEach((file) => formData.append("files+", file));
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 120000);
  let updatedProject;
  try {
    updatedProject = await pb.collection("projects").update(project.id, formData, {
      requestKey: null,
      signal: controller.signal
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("Zeitüberschreitung beim Hochladen der Dateien.");
    }
    const serverMessage = error?.response?.data?.files?.message;
    if (error?.status === 400 && serverMessage) {
      error.userMessage = `Upload abgelehnt: ${serverMessage}`;
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
  const previousFileSet = new Set(previousFiles);
  const newFileNames = (updatedProject.files || []).filter((fileName) => !previousFileSet.has(fileName));
  const levelByFileIndex = files.map((file) => Number(file?.securityLevel) || fileUploadSecurityLevel);
  const levels = buildNextFileSecurityLevels(updatedProject, newFileNames);
  newFileNames.forEach((fileName, index) => {
    levels[fileName] = Math.min(
      Math.max(1, Math.round(levelByFileIndex[index] || fileUploadSecurityLevel)),
      effectiveSecurityLevel
    );
  });
  const fileFolderMap = buildNextFileFolders(updatedProject, newFileNames);
  newFileNames.forEach((fileName, index) => {
    fileFolderMap[fileName] = files[index]?.folderId || "";
  });
  updatedProject = await pb.collection("projects").update(project.id, {
    fileSecurityLevels: levels,
    fileFolders: fileFolderMap
  });
  return updatedProject;
};

const updateProjectFileFolder = async (fileName, folderId) => {
  if (!selectedProject?.id) return;
  if (folderId && !visibleFileFolders.some((folder) => folder.id === folderId)) return;
  const folders = parseFileFolders(selectedProject.fileFolders);
  folders[fileName] = folderId;
  try {
    const updatedProject = await pb.collection("projects").update(selectedProject.id, { fileFolders: folders });
    setSelectedProject(updatedProject);
    setOriginalProject(updatedProject);
    setForm(updatedProject);
    setProjects((previous) => previous.map((project) => project.id === updatedProject.id ? updatedProject : project));
  } catch (error) {
    console.error("Datei-Ordner konnte nicht geändert werden:", error);
    setToast("❌ Datei-Ordner konnte nicht geändert werden.");
    scheduleToastDismiss(3000);
  }
};

const updateProjectFileSecurityLevel = async (fileName, requestedLevel) => {
  if (!selectedProject?.id) return;
  const level = Math.min(Math.max(1, Math.round(Number(requestedLevel) || 1)), effectiveSecurityLevel);
  const levels = parseFileSecurityLevels(selectedProject.fileSecurityLevels);
  levels[fileName] = level;
  try {
    const updatedProject = await pb.collection("projects").update(selectedProject.id, { fileSecurityLevels: levels });
    setSelectedProject(updatedProject);
    setOriginalProject(updatedProject);
    setForm(updatedProject);
    setProjects((previous) => previous.map((project) => project.id === updatedProject.id ? updatedProject : project));
    setToast(`Sicherheitsstufe ${level} gespeichert.`);
    scheduleToastDismiss(2000);
  } catch (error) {
    console.error("Datei-Sicherheitsstufe konnte nicht gespeichert werden:", error);
    setToast("❌ Datei-Sicherheitsstufe konnte nicht gespeichert werden.");
    scheduleToastDismiss(3000);
  }
};

const saveFileUploadSecurityLevel = async (requestedLevel) => {
  if (!user?.id) return;
  const level = Math.min(Math.max(1, Math.round(Number(requestedLevel) || 1)), effectiveSecurityLevel);
  setFileUploadSecurityLevel(level);
  try {
    const updatedUser = await pb.collection("users").update(user.id, { defaultFileSecurityLevel: level });
    setUser(updatedUser);
    setToast(`Standard-Sicherheitsstufe ${level} gespeichert.`);
    scheduleToastDismiss(2000);
  } catch (error) {
    console.error("Standard-Sicherheitsstufe konnte nicht gespeichert werden:", error);
    setToast("❌ Standard-Sicherheitsstufe konnte nicht gespeichert werden.");
    scheduleToastDismiss(3000);
  }
};

const getProjectFileUrl = (project, fileName) =>
  resolveProjectFileUrl(pb, project, fileName, connectionOffline);

const getProjectFileIconType = (fileName) => {
  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  if (extension === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic"].includes(extension)) return "image";
  if (["xls", "xlsx", "csv", "ods"].includes(extension)) return "spreadsheet";
  if (["ppt", "pptx", "odp"].includes(extension)) return "presentation";
  if (["doc", "docx", "odt", "rtf", "txt", "md"].includes(extension)) return "text";
  if (["zip", "rar", "7z", "tar", "gz"].includes(extension)) return "archive";
  if (["mp3", "wav", "ogg", "m4a", "flac"].includes(extension)) return "audio";
  if (["mp4", "mov", "avi", "mkv", "webm"].includes(extension)) return "video";
  return "generic";
};

// Speichert Daten als Datei: in der Desktop-App direkt im Standard-Downloadordner,
// im Browser als normaler Download.
const saveDownloadedData = async (fileName, data, contentType) => {
  if (window.desktopAPI?.saveProjectFile) {
    const result = await window.desktopAPI.saveProjectFile({ fileName, data });
    if (!result?.success) throw new Error(result?.error || "Datei konnte nicht gespeichert werden.");
    setToast(`Datei gespeichert: ${result.path}`);
    return;
  }
  const objectUrl = URL.createObjectURL(new Blob([data], { type: contentType || "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  setToast("Download gestartet");
};

const downloadProjectFile = async (project, fileName) => {
  try {
    const url = await getProjectFileUrl(project, fileName);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Download fehlgeschlagen (HTTP ${response.status}).`);
    const data = await response.arrayBuffer();
    await saveDownloadedData(fileName, data, response.headers.get("content-type"));
  } catch (error) {
    console.error("Datei konnte nicht heruntergeladen werden:", error);
    setToast(`❌ ${error.message || "Datei konnte nicht heruntergeladen werden"}`);
  }
  scheduleToastDismiss(3500);
};

const renameProjectFile = async (fileName, fileIndex) => {
  const newFileName = projectFileNameDraft.trim();
  if (!newFileName) {
    setToast("❌ Der Dateiname darf nicht leer sein.");
    scheduleToastDismiss(3000);
    return;
  }
  if (/[<>:"\/\\|?*\x00-\x1F]/.test(newFileName) || /[. ]$/.test(newFileName) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(newFileName)) {
    setToast("❌ Der Dateiname enthält Zeichen, die unter Windows nicht erlaubt sind.");
    scheduleToastDismiss(3000);
    return;
  }
  if (newFileName === fileName) {
    setProjectFileEditingIndex(null);
    return;
  }

  const currentFiles = mode === "create" ? tempFiles.map((file) => file.name) : selectedProject?.files || [];
  if (currentFiles.some((existingName, index) => index !== fileIndex && existingName.toLowerCase() === newFileName.toLowerCase())) {
    setToast("❌ Eine Datei mit diesem Namen ist bereits vorhanden.");
    scheduleToastDismiss(3000);
    return;
  }

  if (mode === "create") {
    const oldFile = tempFiles[fileIndex];
    if (!oldFile) return;
    const renamedFile = markFilesWithFolder(markFilesWithSecurityLevel(
      [new File([oldFile], newFileName, { type: oldFile.type, lastModified: oldFile.lastModified })],
      Number(oldFile.securityLevel) || fileUploadSecurityLevel
    ), oldFile.folderId || "")[0];
    setTempFiles((previous) => previous.map((file, index) => index === fileIndex ? renamedFile : file));
    setProjectFileEditingIndex(null);
    return;
  }

  if (!selectedProject?.id) return;

  setProjectFileSavingRename(true);
  try {
    const url = await getProjectFileUrl(selectedProject, fileName);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Datei konnte nicht geladen werden (HTTP ${response.status}).`);

    const fileBlob = await response.blob();
    const renamedFile = new File([fileBlob], newFileName, {
      type: fileBlob.type || "application/octet-stream",
      lastModified: Date.now()
    });
    const formData = new FormData();
    formData.append("files+", renamedFile);

    const uploadedProject = await pb.collection("projects").update(selectedProject.id, formData);
    let updatedProject;
    try {
      updatedProject = await pb.collection("projects").update(selectedProject.id, {
        "files-": [fileName]
      });
    } catch (error) {
      setSelectedProject(uploadedProject);
      setOriginalProject(uploadedProject);
      setForm(uploadedProject);
      setProjects((previous) => previous.map((project) => project.id === uploadedProject.id ? uploadedProject : project));
      setProjectFileEditingIndex(null);
      throw new Error(`Die neue Datei wurde hochgeladen, aber die alte Datei konnte nicht entfernt werden. Beide Dateien sind vorhanden. ${error.message || ""}`.trim());
    }

    const levels = parseFileSecurityLevels(uploadedProject.fileSecurityLevels);
    const addedFileName = (updatedProject.files || []).find(
      (candidate) => !(selectedProject.files || []).includes(candidate)
    );
    const oldLevel = getFileSecurityLevel(selectedProject, fileName);
    delete levels[fileName];
    if (addedFileName) levels[addedFileName] = oldLevel;
    updatedProject = await pb.collection("projects").update(selectedProject.id, {
      fileSecurityLevels: buildNextFileSecurityLevels({ ...updatedProject, fileSecurityLevels: levels }),
      fileFolders: (() => {
        const folders = parseFileFolders(updatedProject.fileFolders);
        const previousFolder = getFileFolderId(selectedProject, fileName);
        delete folders[fileName];
        if (addedFileName && previousFolder) folders[addedFileName] = previousFolder;
        return folders;
      })()
    });

    setSelectedProject(updatedProject);
    setOriginalProject(updatedProject);
    setForm(updatedProject);
    setProjects((previous) => previous.map((project) => project.id === updatedProject.id ? updatedProject : project));
    setProjectFileEditingIndex(null);
    setToast("✅ Dateiname geändert.");
    scheduleToastDismiss(2500);
  } catch (error) {
    console.error("Datei konnte nicht umbenannt werden:", error);
    setToast(`❌ ${error.message || "Datei konnte nicht umbenannt werden."}`);
    scheduleToastDismiss(3500);
  } finally {
    setProjectFileSavingRename(false);
  }
};

const openProjectFileInBrowser = async (project, fileName) => {
  let browserWindow;
  try {
    if (!window.desktopAPI?.openFileInBrowser) {
      browserWindow = window.open("", "_blank");
      if (!browserWindow) throw new Error("Der Browser hat das neue Fenster blockiert.");
      browserWindow.document.title = fileName;
    }

    const url = await getProjectFileUrl(project, fileName);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Datei konnte nicht geladen werden (HTTP ${response.status}).`);
    const data = await response.arrayBuffer();

    if (window.desktopAPI?.openFileInBrowser) {
      const result = await window.desktopAPI.openFileInBrowser({ fileName, data });
      if (!result?.success) throw new Error("Datei konnte nicht im Browser geöffnet werden.");
    } else {
      // Nie den Server-Typ übernehmen: HTML/SVG würden sonst im Ursprung der App ausgeführt.
      const previewUrl = URL.createObjectURL(new Blob([data], { type: getSafeBrowserPreviewType(fileName) }));
      browserWindow.location.replace(previewUrl);
      window.setTimeout(() => URL.revokeObjectURL(previewUrl), 30 * 60 * 1000);
    }
  } catch (error) {
    browserWindow?.close();
    console.error("Datei konnte nicht im Browser geöffnet werden:", error);
    setToast(`❌ ${error.message || "Datei konnte nicht im Browser geöffnet werden"}`);
    scheduleToastDismiss(3500);
  }
};

const compressFilesForUpload = async (rawFiles = []) => {
  const files = Array.isArray(rawFiles) ? rawFiles : [];
  return Promise.all(
    files.map(async (file) => {
      if (!file?.type?.startsWith('image/')) return file;

      try {
        const options = {
          maxSizeMB: 1,
          maxWidthOrHeight: 1920,
          useWebWorker: false
        };
        const compressedFile = await imageCompression(file, options);
        return new File([compressedFile], file.name, {
          type: compressedFile.type || file.type,
          lastModified: file.lastModified
        });
      } catch (err) {
        console.warn('Bild-Kompression fehlgeschlagen, nutze Originaldatei.', err);
        return file;
      }
    })
  );
};

const removeLeuchte = (mastIndex, leuchtenIndex) => {
  setForm(prev => {
    const newMasten = [...(prev.masten || [])];
    if (!newMasten[mastIndex]?.leuchten) return prev;
    const newLeuchten = [...newMasten[mastIndex].leuchten];
    newLeuchten.splice(leuchtenIndex, 1);
    newMasten[mastIndex] = { ...newMasten[mastIndex], leuchten: newLeuchten };
    return { ...prev, masten: newMasten };
  });
};

const batchAddMasten = (anzahl, standardLPH, standardTyp, leuchtenTyp) => {
  setForm(prev => {
    const neueMasten = [];
    for (let i = 0; i < anzahl; i++) {
      neueMasten.push({
        id: "",
        lph: standardLPH,
        typ: standardTyp,
        form: "gerade",
        leuchten: leuchtenTyp ? [{ typ: leuchtenTyp, lumen: 2600, anzahl: 1 }] : [],
        fotos: [],
        plaene: []
      });
    }
    return { ...prev, masten: [...(prev.masten || []), ...neueMasten] };
  });
};

// Eine Funktion zum Einloggen
const handleLogin = async (e) => {
  e.preventDefault();
  try {
    const authData = await pb.collection('users').authWithPassword(loginEmail, loginPass);
    closeAppWindows();
    setUser(pb.authStore.model);
    setSessionVerifiedFor(pb.authStore.model?.id || null);

    // Nach erfolgreichem Login die auth-geschuetzten Projekte neu laden.
    await loadProjects();

    // Login-Erfolg direkt anzeigen
    setToast("✅ Login erfolgreich!");
    scheduleToastDismiss(2000);

    // Nach dem Login noch mal kurz die Updates triggern, um den Banner-Status zu aktualisieren
    if (window.electron || window.api) {
      checkForUpdates();
    }

  } catch (err) {
    setLoginPass("");
    if (err?.status === 403) {
      setLoginNotice({ type: "warning", text: "Dein Konto wurde noch nicht von einem Admin freigeschaltet. Bitte warte auf die Freigabe." });
    } else if (err?.status === 400) {
      setLoginNotice({ type: "error", text: "E-Mail oder Passwort ist falsch." });
    } else if (isNetworkError(err)) {
      setLoginNotice({ type: "warning", text: "Keine Internetverbindung. Anmelden ist nur online möglich; offline stehen nur Daten einer bestehenden Anmeldung zur Verfügung." });
    } else {
      setLoginNotice({ type: "error", text: "Login fehlgeschlagen: " + err.message });
    }
  }
};

const handleRegister = async (e) => {
  e.preventDefault();
  if (loginPass !== loginPass2) {
    setLoginNotice({ type: "error", text: "Die Passwörter stimmen nicht überein." });
    return;
  }
  try {
    await pb.collection('users').create({
      email: loginEmail,
      password: loginPass,
      passwordConfirm: loginPass2,
      emailVisibility: true
    });
    setRegisterMode(false);
    setLoginPass("");
    setLoginPass2("");
    setLoginNotice({ type: "success", text: "Registrierung erfolgreich. Ein Admin muss dein Konto noch freischalten, bevor du dich anmelden kannst." });
  } catch (err) {
    const detail = err?.response?.data
      ? Object.values(err.response.data).map((v) => v?.message).filter(Boolean).join(" ")
      : "";
    setLoginNotice({ type: "error", text: "Registrierung fehlgeschlagen. " + (detail || err.message) });
  }
};

const handlePasswordResetRequest = async (e) => {
  e.preventDefault();
  try {
    await pb.collection('users').requestPasswordReset(loginEmail);
    setLoginNotice({
      type: "success",
      text: "Falls ein Konto mit dieser E-Mail-Adresse existiert, wurde eine E-Mail zum Zurücksetzen des Passworts versendet."
    });
  } catch (err) {
    setLoginNotice({ type: "error", text: "Die Anfrage zum Zurücksetzen des Passworts ist fehlgeschlagen: " + err.message });
  }
};

const handlePasswordChange = async (e) => {
  e.preventDefault();
  setPasswordChangeNotice(null);
  if (newPassword !== newPasswordConfirm) {
    setPasswordChangeNotice({ type: "error", text: "Die neuen Passwörter stimmen nicht überein." });
    return;
  }
  if (newPassword.length < 8) {
    setPasswordChangeNotice({ type: "error", text: "Das neue Passwort muss mindestens 8 Zeichen lang sein." });
    return;
  }

  try {
    await pb.collection('users').update(user.id, {
      oldPassword: currentPassword,
      password: newPassword,
      passwordConfirm: newPasswordConfirm
    });
    setCurrentPassword("");
    setNewPassword("");
    setNewPasswordConfirm("");
    setPasswordChangeNotice({ type: "success", text: "Dein Passwort wurde geändert." });
  } catch (err) {
    const detail = err?.response?.data
      ? Object.values(err.response.data).map((value) => value?.message).filter(Boolean).join(" ")
      : "";
    setPasswordChangeNotice({ type: "error", text: "Das Passwort konnte nicht geändert werden: " + (detail || err.message) });
  }
};

// Eine Funktion zum Ausloggen
const handleLogout = () => {
  pb.authStore.clear();
  closeAppWindows();
  setUser(null);
  setMode("list");
};

  useEffect(() => {
    if (notesRef.current) {
      notesRef.current.style.height = "auto";
      notesRef.current.style.height =
        notesRef.current.scrollHeight + "px";
    }
  }, [form.notes]);

  const copyTemplate = () => {
  navigator.clipboard.writeText(buildProjectTemplate(form));
  if (setToast) {
    setToast("Vorlage kopiert!");
    scheduleToastDismiss(2000);
  }
};

  const loadProjects = async () => {
  // Antworten einer vorherigen Sitzung (Kontowechsel) werden verworfen.
  const requestUserId = pb.authStore.model?.id || null;
  const isStale = () => (pb.authStore.model?.id || null) !== requestUserId;
  try {
    const records = await pb.collection('projects').getFullList({
      sort: '-created',
      requestKey: null,
    });
    if (isStale()) return;
    setProjects(records);
    setOfflineSnapshotAt(null);
    setServerUnreachable(false);
    setProjectsFreshFor(requestUserId);
  } catch (error) {
    if (isStale()) return;
    if (canUseOfflineMode() && isNetworkError(error)) {
      setServerUnreachable(true);
      setProjectsFreshFor(null);
      const snapshot = await loadOfflineSnapshot(requestUserId);
      if (isStale()) return;
      if (snapshot) {
        setProjects(snapshot.projects);
        setOfflineSnapshotAt(snapshot.savedAt);
      }
      return;
    }
    console.error("Fehler beim Laden:", error);
    setToast("Serververbindung fehlgeschlagen");
  } finally {
    if (!isStale()) setProjectsLoaded(true);
  }
};

  // Beim Start, nach Anmeldung und sobald wieder Netz da ist neu laden.
  useEffect(() => {
    loadProjects();
  }, [user?.id, isOnline]);

  // Netz gemeldet, aber Server nicht erreichbar (z. B. schlechter Empfang): regelmäßig erneut versuchen.
  // Gilt auch ohne gespeicherten Offline-Stand.
  useEffect(() => {
    if (!serverUnreachable || !isOnline) return undefined;
    const timer = window.setInterval(loadProjects, 30000);
    return () => window.clearInterval(timer);
  }, [serverUnreachable, isOnline]);

  useEffect(() => {
    if (!user?.id) return undefined;

    let unsubscribe;
    let cancelled = false;

    const subscribe = async () => {
      try {
        unsubscribe = await pb.collection("projects").subscribe("*", (event) => {
          const record = event.record;
          if (!record?.id) return;

          setProjects((previous) => {
            if (event.action === "delete") {
              return previous.filter((project) => project.id !== record.id);
            }

            const existing = previous.find((project) => project.id === record.id);
            if (existing) {
              return previous.map((project) => project.id === record.id ? record : project);
            }
            return [record, ...previous];
          });

          const currentProject = selectedProjectRef.current;
          if (currentProject?.id !== record.id) return;

          if (event.action === "delete") {
            setSelectedProject(null);
            setOriginalProject(null);
            setForm(emptyForm);
            setMode("list");
            setToast("Die geöffnete Baustelle wurde in einer anderen Sitzung gelöscht.");
            scheduleToastDismiss(3000);
            return;
          }

          const hasUnsavedChanges = getFormSnapshot(formRef.current) !== getFormSnapshot(originalProjectRef.current);
          setSelectedProject(record);

          if (!hasUnsavedChanges) {
            const currentTab = activeTabRef.current;
            openProject(record);
            setActiveTab(currentTab);
          }
        }, { requestKey: null });
      } catch (error) {
        if (!cancelled) {
          console.error("Live-Synchronisierung der Baustellen konnte nicht gestartet werden:", error);
        }
      }
    };

    subscribe();
    return () => {
      cancelled = true;
      unsubscribe?.();
      pb.collection("projects").unsubscribe("*").catch((error) => {
        console.error("Live-Synchronisierung der Baustellen konnte nicht beendet werden:", error);
      });
    };
  }, [user?.id, reconnectCount]);

  const loadCrews = async () => {
    try {
      const records = await pb.collection('crews').getFullList({ sort: 'sortOrder,name', requestKey: null });
      setCrews(records);
    } catch (error) {
      console.error("Fehler beim Laden der Truppen:", error);
    }
  };

  const loadFileFolders = async () => {
    try {
      const records = await pb.collection("file_folders").getFullList({
        sort: "sortOrder,name",
        requestKey: null
      });
      setFileFolders(records);
      setFileFoldersLoaded(true);
    } catch (error) {
      if (canUseOfflineMode() && isNetworkError(error)) {
        // Offline kein Fehler-Toast; nach dem Wiederverbinden wird neu geladen.
        setServerUnreachable(true);
        const snapshot = await loadOfflineSnapshot(pb.authStore.model?.id);
        if (snapshot) setFileFolders(snapshot.fileFolders);
        return;
      }
      console.error("Dateiordner konnten nicht geladen werden:", error);
      setToast("Dateiordner konnten nicht geladen werden.");
    }
  };

  useEffect(() => {
    if (user?.id) loadFileFolders();
  }, [user?.id, reconnectCount]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let unsubscribe;
    pb.collection("file_folders").subscribe("*", (event) => {
      setFileFolders((previous) => {
        if (event.action === "delete") return previous.filter((folder) => folder.id !== event.record.id);
        const next = previous.some((folder) => folder.id === event.record.id)
          ? previous.map((folder) => folder.id === event.record.id ? event.record : folder)
          : [...previous, event.record];
        return next.sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
      });
    }, { requestKey: null })
      .then((callback) => { unsubscribe = callback; })
      .catch((error) => console.error("Live-Synchronisierung der Dateiordner fehlgeschlagen:", error));
    return () => {
      unsubscribe?.();
      pb.collection("file_folders").unsubscribe("*").catch(() => {});
    };
  }, [user?.id, reconnectCount]);

  const createFileFolder = async (event) => {
    event.preventDefault();
    if (!hasAdminRole) return;
    const name = newFileFolderName.trim();
    if (!name) return;
    try {
      const folder = await pb.collection("file_folders").create({
        name,
        securityLevel: Math.min(Math.max(1, Number(newFileFolderLevel) || 1), effectiveSecurityLevel),
        defaultExpanded: true,
        sortOrder: fileFolders.length
      });
      setFileFolders((previous) =>
        previous.some((item) => item.id === folder.id)
          ? previous
          : [...previous, folder].sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      );
      setNewFileFolderName("");
    } catch (error) {
      const detail = error?.response?.data
        ? Object.values(error.response.data).map((value) => value?.message).filter(Boolean).join(" ")
        : "";
      setToast(`❌ Dateiordner konnte nicht angelegt werden: ${detail || error.message}`);
      scheduleToastDismiss(4000);
    }
  };

  const updateFileFolder = async (folder, values) => {
    if (!hasAdminRole) return;
    try {
      const updated = await pb.collection("file_folders").update(folder.id, values);
      setFileFolders((previous) => previous.map((item) => item.id === updated.id ? updated : item));
      if ("defaultExpanded" in values) {
        setFileFolderExpansionOverrides((previous) => {
          const next = { ...previous };
          delete next[folder.id];
          return next;
        });
      }
    } catch (error) {
      console.error("Dateiordner konnte nicht geändert werden:", error);
      setToast(`❌ Dateiordner konnte nicht geändert werden: ${error.message}`);
      scheduleToastDismiss(3000);
    }
  };

  const deleteFileFolder = async (folder) => {
    if (!hasAdminRole) return;
    if (!await requestAppConfirmation(
      `Ordner „${folder.name}“ wirklich löschen? Die Dateien bleiben erhalten und wechseln in „Ohne Ordner“.`,
      "Dateiordner löschen?",
      selectedProject?.id || null
    )) return;
    try {
      await pb.collection("file_folders").delete(folder.id);
      setFileFolders((previous) => previous.filter((item) => item.id !== folder.id));
    } catch (error) {
      console.error("Dateiordner konnte nicht gelöscht werden:", error);
      setToast(`❌ Dateiordner konnte nicht gelöscht werden: ${error.message}`);
      scheduleToastDismiss(3000);
    }
  };

  useEffect(() => {
    loadCrews();
  }, [user?.id, reconnectCount]);

  useEffect(() => {
    if (!user?.id) {
      setScheduleEntries([]);
      return undefined;
    }

    let active = true;
    let loaded = false;
    let unsubscribe;
    const collection = pb.collection('schedule_entries');
    const pendingEvents = new Map();

    const applyRecord = (record, action) => {
      if (!record?.id) return;
      setScheduleEntries((previous) => {
        if (action === 'delete') {
          return previous.filter((entry) => entry.id !== record.id);
        }

        const existingIndex = previous.findIndex((entry) => entry.id === record.id);
        if (existingIndex < 0) return [...previous, record];
        const next = [...previous];
        next[existingIndex] = {
          ...previous[existingIndex],
          ...record,
          expand: record.expand || previous[existingIndex].expand
        };
        return next;
      });
    };

    const handleRealtimeEvent = async (event) => {
      const record = event?.record;
      if (!record?.id) return;

      let resolvedRecord = record;
      if (event.action !== 'delete') {
        try {
          resolvedRecord = await collection.getOne(record.id, {
            expand: 'project,crew',
            requestKey: null
          });
        } catch (error) {
          console.warn('Bauzeitenplan-Eintrag konnte nicht vollständig aktualisiert werden:', error);
        }
      }

      if (!loaded) pendingEvents.set(record.id, { record: resolvedRecord, action: event.action });
      if (active) {
        applyRecord(resolvedRecord, event.action);
        void loadProjects();
      }
    };

    const init = async () => {
      try {
        try {
          unsubscribe = await collection.subscribe('*', handleRealtimeEvent, { requestKey: null });
          if (!active) {
            unsubscribe();
            return;
          }
        } catch (error) {
          if (!active) return;
          console.error("Live-Synchronisierung des Bauzeitenplans konnte nicht gestartet werden:", error);
        }

        const records = await collection.getFullList({
          expand: 'project,crew',
          requestKey: null
        });
        if (!active) return;

        const mergedRecords = [...records];
        pendingEvents.forEach(({ record, action }, id) => {
          const index = mergedRecords.findIndex((entry) => entry.id === id);
          if (action === 'delete') {
            if (index >= 0) mergedRecords.splice(index, 1);
          } else if (index >= 0) {
            mergedRecords[index] = { ...mergedRecords[index], ...record, expand: record.expand || mergedRecords[index].expand };
          } else {
            mergedRecords.push(record);
          }
        });
        loaded = true;
        pendingEvents.clear();
        setScheduleEntries(mergedRecords);
      } catch (error) {
        if (active) console.error("Fehler beim Synchronisieren des Bauzeitenplans:", error);
      }
    };

    init();
    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, [user?.id, reconnectCount]);

  const addCrew = async (name) => {
    try {
      const record = await pb.collection('crews').create({ name, active: true, sortOrder: crews.length });
      setCrews((prev) => [...prev, record]);
      return record;
    } catch (error) {
      console.error(error);
      setToast("Fehler beim Anlegen der Truppe");
      scheduleToastDismiss(2500);
      return undefined;
    }
  };

  const deleteCrew = async (crewId) => {
    if (!await requestAppConfirmation("Truppe wirklich löschen? Zugehörige Einplanungen im Bauzeitenplan werden ebenfalls entfernt.", "Truppe löschen?")) return false;
    try {
      await pb.collection('crews').delete(crewId);
      setCrews((prev) => prev.filter((c) => c.id !== crewId));
      setScheduleEntries((prev) => prev.filter((entry) => entry.crew !== crewId));
      return true;
    } catch (error) {
      console.error(error);
      setToast("Fehler beim Löschen der Truppe");
      scheduleToastDismiss(2500);
      return false;
    }
  };

  const reorderCrews = async (orderedIds) => {
    const previousCrews = crews;
    const reordered = orderedIds
      .map((id, index) => {
        const crew = crews.find((c) => c.id === id);
        return crew ? { ...crew, sortOrder: index } : null;
      })
      .filter(Boolean);
    setCrews(reordered);
    try {
      await Promise.all(reordered.map((crew, index) => pb.collection('crews').update(crew.id, { sortOrder: index })));
      return true;
    } catch (error) {
      console.error(error);
      setCrews(previousCrews);
      setToast("Fehler beim Speichern der Truppen-Reihenfolge");
      scheduleToastDismiss(2500);
      return false;
    }
  };

  const createScheduleEntry = async (projectId, crewId, startDate) => {
    const projectRow = bzpProjectRows.find((row) => row.id === projectId);
    const workDays = projectRow?.remainingWorkDays ?? 0;
    if (workDays <= 0) {
      setProjectToast("Die Baustelle ist bereits vollständig verplant", projectId);
      scheduleToastDismiss(2500);
      return;
    }
    let start = startOfDay(startDate);
    while (isWeekendDay(start)) start = addDays(start, 1);
    const endDate = addWorkDaysToDate(start, workDays);
    const color = pickEntryColor(crews, scheduleEntries, crewId, start, endDate);
    try {
      const record = await pb.collection('schedule_entries').create({
        project: projectId,
        crew: crewId,
        start_date: start.toISOString(),
        end_date: endDate.toISOString(),
        color
      });
      const enrichedEntry = {
        ...record,
        expand: {
          project: projects.find((p) => p.id === projectId) || null,
          crew: crews.find((c) => c.id === crewId) || null
        }
      };
      setScheduleEntries((prev) => [...prev, enrichedEntry]);
      const currentProject = projects.find((p) => p.id === projectId);
      if (currentProject && !getProjectStatuses(currentProject).includes("Geplant")) {
        const statuses = [...getProjectStatuses(currentProject), "Geplant"]
          .sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
        const updatedProject = await pb.collection('projects').update(projectId, {
          status: statuses[0],
          statuses
        });
        setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, ...updatedProject } : p)));
      }
    } catch (error) {
      console.error(error);
      setProjectToast("Fehler beim Einplanen der Baustelle", projectId);
      scheduleToastDismiss(2500);
    }
  };

  const updateScheduleEntry = async (entryId, updates) => {
    const existing = scheduleEntries.find((entry) => entry.id === entryId);
    if (!existing) return;
    const start = startOfDay(new Date(updates.start_date));
    const end = startOfDay(new Date(updates.end_date));
    const crewId = updates.crew || existing.crew;
    const color = pickEntryColor(crews, scheduleEntries, crewId, start, end, entryId);
    try {
      const record = await pb.collection('schedule_entries').update(entryId, {
        crew: crewId,
        start_date: start.toISOString(),
        end_date: end.toISOString(),
        color
      });
      setScheduleEntries((prev) => prev.map((entry) => (entry.id === entryId ? {
        ...entry,
        ...record,
        expand: {
          ...entry.expand,
          crew: crews.find((crew) => crew.id === crewId) || null
        }
      } : entry)));
    } catch (error) {
      console.error(error);
      setToast("Fehler beim Aktualisieren der Einplanung");
      scheduleToastDismiss(2500);
    }
  };

  const createFreetextEntry = async (crewId, startDate, endDate, text) => {
    const start = startOfDay(startDate);
    const end = startOfDay(endDate);
    const color = pickEntryColor(crews, scheduleEntries, crewId, start, end);
    try {
      const record = await pb.collection('schedule_entries').create({
        crew: crewId,
        start_date: start.toISOString(),
        end_date: end.toISOString(),
        notes: text,
        color
      });
      const enrichedEntry = {
        ...record,
        expand: { project: null, crew: crews.find((c) => c.id === crewId) || null }
      };
      setScheduleEntries((prev) => [...prev, enrichedEntry]);
    } catch (error) {
      console.error(error);
      setToast("Fehler beim Anlegen des Freitext-Eintrags");
      scheduleToastDismiss(2500);
    }
  };

  const deleteScheduleEntry = async (entryId) => {
    const entry = scheduleEntries.find((item) => item.id === entryId);
    if (!entry) return;
    const projectId = entry.project || entry.expand?.project?.id || null;
    const projectName = entry.expand?.project?.name || projects.find((project) => project.id === projectId)?.name || "diese Einplanung";
    if (!await requestAppConfirmation(`Die Einplanung „${projectName}" wirklich aus dem Bauzeitenplan entfernen?`, "Einplanung entfernen?", projectId)) return;
    try {
      await pb.collection('schedule_entries').delete(entryId);
      setScheduleEntries((prev) => prev.filter((entry) => entry.id !== entryId));
    } catch (error) {
      console.error(error);
      setToast("Fehler beim Entfernen der Einplanung");
      scheduleToastDismiss(2500);
    }
  };

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (statusFilterRef.current && !statusFilterRef.current.contains(event.target)) {
        setStatusFilterOpen(false);
      }
      if (typeFilterRef.current && !typeFilterRef.current.contains(event.target)) {
        setTypeFilterOpen(false);
      }
      if (ordersExportTypeFilterRef.current && !ordersExportTypeFilterRef.current.contains(event.target)) {
        setOrdersExportTypeFilterOpen(false);
      }
      if (ordersExportStatusFilterRef.current && !ordersExportStatusFilterRef.current.contains(event.target)) {
        setOrdersExportStatusFilterOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const isMultiFilterChecked = (value, selectedValues) =>
    selectedValues.includes(value) || selectedValues.includes("Alle");

  const toggleMultiFilterValue = (value, selectedValues, setSelectedValues, options = []) => {
    if (value === "Alle") {
      setSelectedValues(["Alle"]);
      return;
    }

    const allValues = options.map((o) => o.value).filter((v) => v !== "Alle");
    // Bei "Alle" sind alle Optionen markiert
    const current = selectedValues.includes("Alle") ? allValues : selectedValues;
    let next;
    if (current.includes(value)) {
      next = current.filter((v) => v !== value);
    } else {
      next = [...current, value];
    }

    const everythingSelected = allValues.length > 0 && allValues.every((v) => next.includes(v));
    setSelectedValues(next.length === 0 || everythingSelected ? ["Alle"] : next);
  };

  const getMultiFilterSummary = (selectedValues, options) => {
    if (selectedValues.includes("Alle") || selectedValues.length === 0) return "Alle";
    if (selectedValues.length === 1) {
      return options.find((opt) => opt.value === selectedValues[0])?.label || selectedValues[0];
    }
    return `${selectedValues.length} ausgewählt`;
  };

  const matchesStatusFilter = (projectStatus) => {
    if (selectedStatusFilters.includes("Alle") || selectedStatusFilters.length === 0) return true;
    const statuses = Array.isArray(projectStatus) ? projectStatus : [projectStatus];
    return statuses.some((status) => selectedStatusFilters.includes(status));
  };

  const keepOnlyOneStatusFilter = (value) => {
    if (value === "Alle") {
      setSelectedStatusFilters(["Alle"]);
      return;
    }
    setSelectedStatusFilters([value]);
  };

  const keepOnlyOneTypeFilter = (value) => {
    if (value === "Alle") {
      setSelectedTypeFilters(["Alle"]);
      return;
    }
    setSelectedTypeFilters([value]);
  };

  const matchesTypeFilter = (projectType) => {
    if (selectedTypeFilters.includes("Alle") || selectedTypeFilters.length === 0) return true;
    return selectedTypeFilters.includes(projectType);
  };

  const filteredProjects = projects.filter((p) => {
    const text = search.toLowerCase();
    return (
      (p.name?.toLowerCase().includes(text) ||
        p.address?.toLowerCase().includes(text) ||
        p.westnetz?.toLowerCase().includes(text) ||
        p.notes?.toLowerCase().includes(text) ||
        p.ab_hsw?.toLowerCase().includes(text) ||
        p.ab_mueller?.toLowerCase().includes(text) ||
        p.type?.toLowerCase().includes(text) ||
        p.pgk?.toLowerCase().includes(text)) &&
      (!allowedStatuses || getProjectStatuses(p).some((s) => allowedStatuses.has(s))) &&
      matchesStatusFilter(getProjectStatuses(p)) &&
      matchesTypeFilter(p.type)
    );
  });

  const searchLocation = async (query) => {
    if (!query || query.length < 3) {
      setSearchResults([]);
      return;
    }

    try {
      const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5`
      );
      if (!res.ok) {
        setSearchResults([]);
        return;
      }
      const data = await res.json();
      setSearchResults(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      setSearchResults([]);
    }
  };

const sanitizeAufmassNumber = (value) => {
  if (typeof value !== 'string') return value;
  const trimmedValue = value.trim();
  if (!trimmedValue.startsWith('-')) return value;
  const absoluteValue = trimmedValue.slice(1).trim().replace(',', '.');
  if (!absoluteValue || absoluteValue === '.') return '';
  return Number.isFinite(Number(absoluteValue)) ? '0' : '';
};

const updateAufmass = async (index, field, value) => {
  const safeValue = sanitizeAufmassNumber(value);
  if (updateSharedMast({}, field, safeValue) && !canEditSharedMastData) {
    setAlertToast({ show: true, message: "Für gemeinsame Mastdaten sind Bearbeitungsrechte für Aufmaß und Masten erforderlich." });
    return;
  }
  const mast = form.aufmass?.masten?.[index];
  if (!mast) return;
  const clearedFields = getAufmassClearedFields(mast, field, safeValue);
  if (hasAufmassValues(mast, clearedFields)) {
    if (!await requestAppConfirmation(
      "Durch diese Änderung werden abhängige Aufmaßwerte gelöscht. Möchtest du fortfahren?",
      "Aufmaßwerte löschen?",
      selectedProject?.id || null
    )) return;
    if (formRef.current.aufmass?.masten?.[index] !== mast) {
      setAlertToast({ show: true, message: "Die Aufmaßdaten haben sich geändert. Bitte versuche es erneut." });
      return;
    }
  }
  setForm(prev => {
    // Sicherstellen, dass die Struktur existiert
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    const aktuellerMast = neueMasten[index];
    if (!aktuellerMast) return prev;
    const bereinigterMast = clearAufmassFields(aktuellerMast, getAufmassClearedFields(aktuellerMast, field, safeValue));

    if (field === 'sondersacheRinnenflussX' || field === 'sondersacheRinnenflussY') {
      const naechsterMast = { ...bereinigterMast, [field]: safeValue };
      const flaeche = calculateArea(naechsterMast.sondersacheRinnenflussX, naechsterMast.sondersacheRinnenflussY);
      naechsterMast.sondersacheRinnenfluss = flaeche > 0 ? String(flaeche) : "";
      neueMasten[index] = naechsterMast;
    } else if (field === 'sondersacheMuellerRinnenflussX' || field === 'sondersacheMuellerRinnenflussY') {
      const naechsterMast = { ...bereinigterMast, [field]: safeValue };
      const flaeche = calculateArea(naechsterMast.sondersacheMuellerRinnenflussX, naechsterMast.sondersacheMuellerRinnenflussY);
      naechsterMast.sondersacheMuellerRinnenfluss = flaeche > 0 ? String(flaeche) : "";
      neueMasten[index] = naechsterMast;
    } else {
      neueMasten[index] = { ...bereinigterMast, [field]: safeValue };
    }

    const sharedChanges = updateSharedMast(aktuellerMast, field, safeValue);
    const masten = syncSharedMast(aktuellerMast, field, safeValue, aktuellesAufmass.masten || [], prev.masten || [], index);
    if (field === "lichtpunkthoehe" && sharedChanges) {
      neueMasten[index] = { ...neueMasten[index], ...sharedChanges };
    } else if (field === "aktion" && (safeValue === "Montage" || safeValue === "Demontage")) {
      const height = safeValue === "Demontage" ? aktuellerMast.lphAlt : aktuellerMast.lphNeu;
      if (height !== undefined && height !== "") neueMasten[index].lichtpunkthoehe = height;
    }

    return {
      ...prev,
      masten,
      aufmass: {
        ...aktuellesAufmass,
        masten: neueMasten
      }
    };
  });
};

const addExtraOberflaeche = (index) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentExtras = normalizeExtraSurfaces(neueMasten[index].oberflaechenExtra);
    neueMasten[index] = {
      ...neueMasten[index],
      oberflaechenExtra: [...currentExtras, createExtraSurface()]
    };

    return {
      ...prev,
      aufmass: {
        ...aktuellesAufmass,
        masten: neueMasten
      }
    };
  });
};

const updateExtraOberflaeche = (index, extraIndex, field, value) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentExtras = normalizeExtraSurfaces(neueMasten[index].oberflaechenExtra);
    if (!currentExtras[extraIndex]) return prev;

    currentExtras[extraIndex] = {
      ...currentExtras[extraIndex],
      [field]: field === 'typ' ? normalizeSurfaceType(value) : sanitizeAufmassNumber(value)
    };

    neueMasten[index] = {
      ...neueMasten[index],
      oberflaechenExtra: currentExtras
    };

    return {
      ...prev,
      aufmass: {
        ...aktuellesAufmass,
        masten: neueMasten
      }
    };
  });
};

const removeExtraOberflaeche = (index, extraIndex) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentExtras = normalizeExtraSurfaces(neueMasten[index].oberflaechenExtra);
    neueMasten[index] = {
      ...neueMasten[index],
      oberflaechenExtra: currentExtras.filter((_, idx) => idx !== extraIndex)
    };

    return {
      ...prev,
      aufmass: {
        ...aktuellesAufmass,
        masten: neueMasten
      }
    };
  });
};

// Montagegrube-Oberflächen (Müller): gleiche Liste-mit-Massen-Logik wie oberflaechenExtra, aber je Listenfeld (ANS/ÄND/ABR).
const addMontagegrubeOberflaeche = (index, listField) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentList = normalizeExtraSurfaces(neueMasten[index][listField]);
    neueMasten[index] = {
      ...neueMasten[index],
      [listField]: [...currentList, createExtraSurface()]
    };

    return { ...prev, aufmass: { ...aktuellesAufmass, masten: neueMasten } };
  });
};

const updateMontagegrubeOberflaeche = (index, listField, extraIndex, field, value) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentList = normalizeExtraSurfaces(neueMasten[index][listField]);
    if (!currentList[extraIndex]) return prev;

    currentList[extraIndex] = {
      ...currentList[extraIndex],
      [field]: field === 'typ' ? normalizeSurfaceType(value) : sanitizeAufmassNumber(value)
    };

    neueMasten[index] = { ...neueMasten[index], [listField]: currentList };
    return { ...prev, aufmass: { ...aktuellesAufmass, masten: neueMasten } };
  });
};

const removeMontagegrubeOberflaeche = (index, listField, extraIndex) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentList = normalizeExtraSurfaces(neueMasten[index][listField]);
    neueMasten[index] = { ...neueMasten[index], [listField]: currentList.filter((_, idx) => idx !== extraIndex) };
    return { ...prev, aufmass: { ...aktuellesAufmass, masten: neueMasten } };
  });
};

// Graben-Oberflächen (Müller): mehrere Oberflächentypen je mit eigener Länge (m) pro Graben (ANS/ÄND/ABR).
const addGrabenOberflaeche = (index, listField) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentList = normalizeGrabenSurfaces(neueMasten[index][listField]);
    neueMasten[index] = {
      ...neueMasten[index],
      [listField]: [...currentList, createGrabenSurface()]
    };

    return { ...prev, aufmass: { ...aktuellesAufmass, masten: neueMasten } };
  });
};

const updateGrabenOberflaeche = (index, listField, entryIndex, field, value) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentList = normalizeGrabenSurfaces(neueMasten[index][listField]);
    if (!currentList[entryIndex]) return prev;

    currentList[entryIndex] = {
      ...currentList[entryIndex],
      [field]: field === 'typ' ? normalizeGrabenSurfaceType(value) : sanitizeAufmassNumber(value)
    };

    neueMasten[index] = { ...neueMasten[index], [listField]: currentList };
    return { ...prev, aufmass: { ...aktuellesAufmass, masten: neueMasten } };
  });
};

const removeGrabenOberflaeche = (index, listField, entryIndex) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const neueMasten = [...(aktuellesAufmass.masten || [])];
    if (!neueMasten[index]) return prev;

    const currentList = normalizeGrabenSurfaces(neueMasten[index][listField]);
    neueMasten[index] = { ...neueMasten[index], [listField]: currentList.filter((_, idx) => idx !== entryIndex) };
    return { ...prev, aufmass: { ...aktuellesAufmass, masten: neueMasten } };
  });
};

const renderGrabenOberflaechenEditor = (originalIndex, m, listField) => (
  <div className="jsx-style-cb61ff5731" >
    {normalizeGrabenSurfaces(m[listField]).map((entry, gIdx) => (
      <div key={entry.id} className="jsx-style-07a9863df0 aufmass-graben-surface-row" >
        <select className="mast-input-base jsx-style-9093435a6b"  value={entry.typ} onChange={(e) => updateGrabenOberflaeche(originalIndex, listField, gIdx, 'typ', e.target.value)}>
          {entry.typ === "Grass" && <option value="Grass" disabled>Gras / Acker (Bestand)</option>}
          {GRABEN_SURFACE_OPTIONS.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
        </select>
        <input type="text" inputMode="decimal" placeholder="Länge" className="mast-input-base jsx-style-28e0141638"  value={entry.laenge} onChange={(e) => updateGrabenOberflaeche(originalIndex, listField, gIdx, 'laenge', e.target.value)} />
        <span className="jsx-style-ce4e2e3fde" >m</span>
        <button type="button" onClick={() => removeGrabenOberflaeche(originalIndex, listField, gIdx)} title="Oberfläche entfernen" aria-label="Grabenoberfläche entfernen" className="jsx-style-915b2ec15c" >×</button>
      </div>
    ))}
    <button type="button" onClick={() => addGrabenOberflaeche(originalIndex, listField)} title="Weitere Graben-Oberfläche hinzufügen" className="jsx-style-e6e98df82c" >+</button>
  </div>
);

const renderMontagegrubeOberflaechenEditor = (originalIndex, m, listField, visibleCount) => {
  if (!(Number(visibleCount) > 0)) return null;
  return (
    <div className="jsx-style-cb61ff5731" >
      <span className="jsx-style-ce4e2e3fde" >Oberfläche Montagegrube:</span>
      {normalizeExtraSurfaces(m[listField]).map((entry, eIdx) => (
        <div key={entry.id} className="jsx-style-07a9863df0" >
          <select className="mast-input-base jsx-style-9093435a6b"  value={entry.typ} onChange={(e) => updateMontagegrubeOberflaeche(originalIndex, listField, eIdx, 'typ', e.target.value)}>
            {SURFACE_OPTIONS.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
          </select>
          <input type="text" inputMode="decimal" placeholder="X" className="mast-input-base jsx-style-2a6e883ba3"  value={entry.x} onChange={(e) => updateMontagegrubeOberflaeche(originalIndex, listField, eIdx, 'x', e.target.value)} />
          <span className="jsx-style-ce4e2e3fde" >×</span>
          <input type="text" inputMode="decimal" placeholder="Y" className="mast-input-base jsx-style-2a6e883ba3"  value={entry.y} onChange={(e) => updateMontagegrubeOberflaeche(originalIndex, listField, eIdx, 'y', e.target.value)} />
          <button type="button" onClick={() => removeMontagegrubeOberflaeche(originalIndex, listField, eIdx)} title="Oberfläche entfernen" className="jsx-style-915b2ec15c" >-</button>
        </div>
      ))}
      <button type="button" onClick={() => addMontagegrubeOberflaeche(originalIndex, listField)} title="Weitere Oberfläche hinzufügen" className="jsx-style-e6e98df82c" >+</button>
    </div>
  );
};

const updateAufmassAllgemein = (field, value) => {
  const safeValue = ['tatsaechlicheWerktage', 'transport'].includes(field)
    ? sanitizeAufmassNumber(value)
    : value;
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    return {
      ...prev,
      aufmass: {
        ...aktuellesAufmass,
        allgemein: {
          ...DEFAULT_AUFMASS_ALLGEMEIN,
          ...(aktuellesAufmass.allgemein || {}),
          [field]: safeValue
        }
      }
    };
  });
};

const autoResizeTextarea = (event) => {
  const el = event?.target || event?.currentTarget;
  if (!el) return;
  el.style.overflowY = 'hidden';
  el.style.height = '0px';
  el.style.height = `${el.scrollHeight}px`;
};

useLayoutEffect(() => {
  if (activeTab !== "Aufmaß") return;

  const elements = document.querySelectorAll('textarea.aufmass-autogrow');
  elements.forEach((el) => {
    el.style.overflowY = 'hidden';
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  });
}, [activeTab, form]);

const handleStatusChange = (newStatus) => {
  setForm(prev => {
    const currentStatuses = getProjectStatuses(prev);
    const isAdding = !currentStatuses.includes(newStatus);
    const replacedStatuses = getStatusesReplacedBy(newStatus);
    const selectedStatuses = !isAdding
      ? currentStatuses.filter((status) => status !== newStatus)
      : [...currentStatuses, newStatus].filter((status) => !replacedStatuses.includes(status));
    if (selectedStatuses.length === 0) return prev;
    const orderedStatuses = selectedStatuses.sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const aktuellesAllgemein = {
      ...DEFAULT_AUFMASS_ALLGEMEIN,
      ...(aktuellesAufmass.allgemein || {})
    };

    const shouldAutoSetProformaDate =
      !currentStatuses.some(isProformaStatus) &&
      orderedStatuses.some(isProformaStatus) &&
      !String(aktuellesAllgemein.proformaRechnungWeggeschicktAm || "").trim();

    return {
      ...prev,
      status: orderedStatuses[0],
      statuses: orderedStatuses,
      aufmass: {
        ...aktuellesAufmass,
        allgemein: {
          ...aktuellesAllgemein,
          proformaRechnungWeggeschicktAm: shouldAutoSetProformaDate
            ? getTodayDateString()
            : aktuellesAllgemein.proformaRechnungWeggeschicktAm
        }
      }
    };
  });
};

const updateNachkalkulation = (field, value) => {
  setForm(prev => {
    const aktuellesAufmass = prev.aufmass || DEFAULT_AUFMASS;
    const aktuelleNachkalkulation = {
      ...DEFAULT_NACHKALKULATION,
      ...(aktuellesAufmass.allgemein?.nachkalkulation || {})
    };

    return {
      ...prev,
      aufmass: {
        ...aktuellesAufmass,
        allgemein: {
          ...DEFAULT_AUFMASS_ALLGEMEIN,
          ...(aktuellesAufmass.allgemein || {}),
          nachkalkulation: {
            ...aktuelleNachkalkulation,
            [field]: value
          }
        }
      }
    };
  });
};

const handleInitialisiereAufmass = () => {
  if (!form.masten || form.masten.length === 0) {
    showAppMessage("Bitte erstelle zuerst Masten im Masten-Tab!");
    return;
  }

  const kopieMasten = form.masten.map(m => ({
    ...m, // Kopiert alle bestehenden Daten (inkl. lichtpunkthoehe, typ, etc.)
    aktion: m.aktion || "Montage",
    // Sicherstellen, dass die Felder existieren und befüllt sind
    lichtpunkthoehe: m.lichtpunkthoehe || "",
    lichtpunkthoeheNeu: m.lichtpunkthoehe || "",
    aufmassKabel: "",
    aufmassKabelErw: "",
    aufmassMuffen: "",
    kabelanschlussAend: "",
    kabelanschlussAbr: "",
    sondersacheRasenkante: "",
    sondersacheBordstein: "",
    sondersacheRinnenfluss: "",
    sondersacheRinnenflussX: "",
    sondersacheRinnenflussY: "",
    sondersacheMuellerRasenkante: "",
    sondersacheMuellerBordstein: "",
    sondersacheMuellerRinnenfluss: "",
    sondersacheMuellerRinnenflussX: "",
    sondersacheMuellerRinnenflussY: "",
    oberflaeche: normalizeSurfaceType(m.oberflaeche || "Grass"),
    oberflaechenExtra: normalizeExtraSurfaces(m.oberflaechenExtra),
    oberflaecheGraben: "Grass",
    oberflaecheGrabenDemo: "Grass",
    oberflaecheGrabenTausch: "Grass",
    grabenOberflaechenAns: [],
    grabenOberflaechenAend: [],
    grabenOberflaechenAbr: [],
    grabenTiefeBreite: "",
    grabenKabelverlegen: "",
    grabenKabelverlegenErw: "",
    muffenMontierenErw: "",
    bodenraketeAns: "",
    montagegrube: "",
    montagegrubeOberflaechenAns: [],
    endmuffenAns: "",
    montagegrubeDemo: "",
    montagegrubeOberflaechenAbr: [],
    endmuffenDemo: "",
    montagegrubeTausch: "",
    montagegrubeOberflaechenAend: [],
    endmuffenTausch: "",
    muffenDemoMontage: "",
    grabenTiefeBreiteDemo: "",
    grabenKabelverlegenDemo: "",
    bodenraketeAbr: "",
    grabenTiefeBreiteTausch: "",
    grabenKabelverlegenTausch: "",
    bodenraketeAend: "",
    lkMontieren: "",
    lkDemontieren: "",
    lkTauschen: "",
    sikaMontieren: "",
    sikaDemontieren: "",
    sikaTauschen: "",
    auslegerMontieren: "",
    auslegerDemontieren: "",
    auslegerTauschen: "",
    steckdosenanschlussMontieren: "",
    steckdosenanschlussDemontieren: ""
  }));

  setForm(prev => ({
    ...prev,
    aufmass: {
      allgemein: {
        ...DEFAULT_AUFMASS_ALLGEMEIN,
        nachkalkulation: {
          ...DEFAULT_NACHKALKULATION,
          ...(prev.aufmass?.allgemein?.nachkalkulation || {})
        }
      },
      masten: kopieMasten
    }
  }));
};

const openProject = (p) => {
  const parseSafe = (data, fallback) => {
    if (!data) return fallback;
    if (typeof data === 'object') return data;
    try { return JSON.parse(data); } catch (e) { return fallback; }
  };

  const parsedPosition = parseSafe(p.position, null);
  const parsedMasten = normalizeMastLabels(parseSafe(p.masten, []));
  const parsedLeuchten = parseSafe(p.leuchten, []);

  // Das Aufmaß-Objekt sicher parsen
  const rawAufmass = parseSafe(p.aufmass, null);

  // Sicherheitsnetz für alte vs. neue Struktur:
  let aufmassMasten = [];
  let allgemeinTransport = "";
  let allgemeinExtraInfos = "";
  let allgemeinTatsaechlicheWerktage = "";
  let allgemeinEinmessungWeggeschicktAm = "";
  let allgemeinMaterialbuchungErfolgtAm = "";
  let allgemeinProformaRechnungWeggeschicktAm = "";
  let allgemeinNachkalkulation = { ...DEFAULT_NACHKALKULATION };

  if (rawAufmass) {
    if (Array.isArray(rawAufmass)) {
      // Altes Format (war nur ein direktes Array)
      aufmassMasten = rawAufmass;
    } else if (typeof rawAufmass === 'object') {
      // Neues Format (Objekt mit allgemein & masten)
      aufmassMasten = rawAufmass.masten || [];
      allgemeinTransport = rawAufmass.allgemein?.transport || "";
      allgemeinExtraInfos = rawAufmass.allgemein?.extraInfos || "";
      allgemeinTatsaechlicheWerktage = rawAufmass.allgemein?.tatsaechlicheWerktage || rawAufmass.allgemein?.echteWerktage || "";
      allgemeinEinmessungWeggeschicktAm = rawAufmass.allgemein?.einmessungWeggeschicktAm || "";
      allgemeinMaterialbuchungErfolgtAm = rawAufmass.allgemein?.materialbuchungErfolgtAm || "";
      allgemeinProformaRechnungWeggeschicktAm = rawAufmass.allgemein?.proformaRechnungWeggeschicktAm || "";
      allgemeinNachkalkulation = {
        ...DEFAULT_NACHKALKULATION,
        ...(rawAufmass.allgemein?.nachkalkulation || {}),
        gesamtHsw: rawAufmass.allgemein?.nachkalkulation?.gesamtHsw || rawAufmass.allgemein?.nachkalkulation?.summeHsw || rawAufmass.allgemein?.summeHsw || "",
        gesamtMueller: rawAufmass.allgemein?.nachkalkulation?.gesamtMueller || rawAufmass.allgemein?.nachkalkulation?.summeMueller || rawAufmass.allgemein?.summeMueller || "",
        subKosten: rawAufmass.allgemein?.nachkalkulation?.subKosten || rawAufmass.allgemein?.nachkalkulation?.fremdkosten || rawAufmass.allgemein?.subKosten || rawAufmass.allgemein?.fremdkosten || ""
      };
    }
  }

  const aufbereiteteAufmassMasten = normalizeMastLabels(aufmassMasten).map(m => ({
    ...m,
    aktion: m.aktion || "Montage",
    lichtpunkthoehe: m.lichtpunkthoehe || "", // 👈 NEU: Lichtpunkthöhe initialisieren
    aufmassKabel: m.aufmassKabel || "",
    aufmassKabelErw: m.aufmassKabelErw || "",
    aufmassMuffen: m.aufmassMuffen || "",
    kabelanschlussAend: m.kabelanschlussAend || "",
    kabelanschlussAbr: m.kabelanschlussAbr || "",
    handarbeitStd: m.handarbeitStd || "",
    aufmassNotiz: m.aufmassNotiz || "",
    montageTyp: m.montageTyp || "Fundament",
    demontageTyp: m.demontageTyp || "Fundament",
    tauschDemoTyp: m.tauschDemoTyp || "Fundament",
    tauschMontageTyp: m.tauschMontageTyp || "Fundament",
    oberflaeche: normalizeSurfaceType(m.oberflaeche || "Grass"),
    oberflaecheX: m.oberflaecheX || "",
    oberflaecheY: m.oberflaecheY || "",
    oberflaechenExtra: normalizeExtraSurfaces(m.oberflaechenExtra),
    grabenTiefeBreite: m.grabenTiefeBreite || "",
    grabenKabelverlegen: m.grabenKabelverlegen || "",
    grabenKabelverlegenErw: m.grabenKabelverlegenErw || "",
    muffenMontierenErw: m.muffenMontierenErw || "",
    bodenraketeAns: m.bodenraketeAns || "",
    oberflaecheGraben: normalizeSurfaceType(m.oberflaecheGraben || "Grass"),
    grabenOberflaechenAns: migrateGrabenSurfaces(m.grabenOberflaechenAns, m.oberflaecheGraben, m.grabenTiefeBreite),
    montagegrube: m.montagegrube || "",
    montagegrubeOberflaechenAns: normalizeExtraSurfaces(m.montagegrubeOberflaechenAns),
    endmuffenAns: m.endmuffenAns || "",
    montagegrubeDemo: m.montagegrubeDemo || "",
    montagegrubeOberflaechenAbr: normalizeExtraSurfaces(m.montagegrubeOberflaechenAbr),
    endmuffenDemo: m.endmuffenDemo || "",
    montagegrubeTausch: m.montagegrubeTausch || "",
    montagegrubeOberflaechenAend: normalizeExtraSurfaces(m.montagegrubeOberflaechenAend),
    endmuffenTausch: m.endmuffenTausch || "",
    muffenDemoMontage: m.muffenDemoMontage || "",
    grabenTiefeBreiteDemo: m.grabenTiefeBreiteDemo || "",
    grabenKabelverlegenDemo: m.grabenKabelverlegenDemo || "",
    bodenraketeAbr: m.bodenraketeAbr || "",
    oberflaecheGrabenDemo: normalizeSurfaceType(m.oberflaecheGrabenDemo || "Grass"),
    grabenOberflaechenAbr: migrateGrabenSurfaces(m.grabenOberflaechenAbr, m.oberflaecheGrabenDemo, m.grabenTiefeBreiteDemo),
    grabenTiefeBreiteTausch: m.grabenTiefeBreiteTausch || "",
    grabenKabelverlegenTausch: m.grabenKabelverlegenTausch || "",
    bodenraketeAend: m.bodenraketeAend || "",
    oberflaecheGrabenTausch: normalizeSurfaceType(m.oberflaecheGrabenTausch || "Grass"),
    grabenOberflaechenAend: migrateGrabenSurfaces(m.grabenOberflaechenAend, m.oberflaecheGrabenTausch, m.grabenTiefeBreiteTausch),
    lkMontieren: m.lkMontieren || "",
    lkDemontieren: m.lkDemontieren || "",
    lkTauschen: m.lkTauschen || "",
    sikaMontieren: m.sikaMontieren || "",
    sikaDemontieren: m.sikaDemontieren || "",
    sikaTauschen: m.sikaTauschen || "",
    auslegerMontieren: m.auslegerMontieren || "",
    auslegerDemontieren: m.auslegerDemontieren || "",
    auslegerTauschen: m.auslegerTauschen || "",
    steckdosenanschlussMontieren: m.steckdosenanschlussMontieren || "",
    steckdosenanschlussDemontieren: m.steckdosenanschlussDemontieren || ""
  }));

  // 🔥 DAS VOLLSTÄNDIGE FORM-OBJEKT EINMAL VORBEREITEN
  const vollständigVorbereitetesProjekt = {
    name: p.name || "",
    address: p.address || "",
    westnetz: p.westnetz || "",
    type: p.type || "Konzept",
    status: getProjectStatuses(p)[0] || "Offen",
    statuses: getProjectStatuses(p),
    pgk: p.pgk || "",
    notes: p.notes || "",
    masten: parsedMasten,
    leuchten: parsedLeuchten, // Zur Sicherheit mit aufnehmen, falls vorhanden
    aufmass: {
      allgemein: {
        transport: allgemeinTransport,
        extraInfos: allgemeinExtraInfos,
        tatsaechlicheWerktage: allgemeinTatsaechlicheWerktage,
        einmessungWeggeschicktAm: allgemeinEinmessungWeggeschicktAm,
        materialbuchungErfolgtAm: allgemeinMaterialbuchungErfolgtAm,
        proformaRechnungWeggeschicktAm: allgemeinProformaRechnungWeggeschicktAm,
        nachkalkulation: allgemeinNachkalkulation
      },
      masten: aufbereiteteAufmassMasten
    },
    log: parseSafe(p.log, []),
    ab_hsw: p.ab_hsw || "",
    ab_mueller: p.ab_mueller || "",
  };

  // States setzen
  setSelectedProject(p);
  setShowAnfahrschadenPositionen(true);
  setSelectedPosition(parsedPosition);
  setFileUploadFolderId(effectiveDefaultFileFolderId);

  // 🔥 WICHTIG: originalProject und form MÜSSEN exakt dasselbe aufbereitete Objekt bekommen!
  setOriginalProject(vollständigVorbereitetesProjekt);
  setForm(vollständigVorbereitetesProjekt);

  setSidebarOpen(true);
  setMode("detail");
  setActiveTab("Allgemein");
  setSearchAddress("");
  searchResults && setSearchResults([]); // Sicherstellen, dass es existiert
};

  const displayLog = useMemo(() => compactLog(form.log).slice().reverse(), [form.log]);

  const exportLog = async () => {
  if (displayLog.length === 0) {
    showAppMessage("Kein Protokoll vorhanden");
    return;
  }

  let text = `ÄNDERUNGSPROTOKOLL - ${String(form.name || "").toUpperCase()}\n`;
  text += `Exportiert am: ${new Date().toLocaleString('de-DE')}\n\n`;

  // Neueste zuerst, eine Zeile je Änderung
  displayLog.forEach((entry) => {
    text += `${formatLogTime(entry)} | ${entry.u || "Unbekannt"}\n`;
    entry.c.forEach((change) => {
      text += `  - ${formatLogChange(change).replace(/\r?\n/g, "\n      ")}\n`;
    });
    if (entry.m) text += `  - ${formatLogMore(entry)}\n`;
    text += `\n`;
  });

  // Dateiname ohne in Windows verbotene Zeichen
  const fileName = `Protokoll_${String(form.name || "Baustelle").replace(/[/\\?%*:|"<>\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '') || "Baustelle"}.txt`;
  try {
    // BOM, damit Windows-Editoren Umlaute richtig anzeigen
    const data = new TextEncoder().encode(`\uFEFF${text}`);
    await saveDownloadedData(fileName, data, "text/plain;charset=utf-8");
  } catch (error) {
    console.error("Protokoll konnte nicht exportiert werden:", error);
    setToast(`❌ ${error.message || "Protokoll konnte nicht exportiert werden"}`);
  }
  scheduleToastDismiss(3500);
};

const [rememberMe, setRememberMe] = useState(false);

// Prüfen, ob beim letzten Mal "Merken" aktiv war
useEffect(() => {
  const savedEmail = localStorage.getItem("baustellen_remembered_email");
  if (savedEmail) {
    setLoginEmail(savedEmail);
    setRememberMe(true);
  }
}, []);

const checkForUpdates = () => {
  // Prüfen, ob wir in der Exe sind
  if (window.electron || window.api) {
    console.log("Triggere Update-Check in der Exe...");

    // Wir sagen dem Hauptprozess, er soll prüfen
    if (window.electron) window.electron.checkUpdates();
    else if (window.api) window.api.checkUpdates();
  }
};

// IN DEINER src/App.jsx (Hier ist setUpdateStatus goldrichtig!)
useEffect(() => {
  const isDesktop = typeof window !== 'undefined' && !!window.desktopAPI;

  if (isDesktop) {
    setUpdateStatus('checking');

    window.desktopAPI.getAppVersion?.()
      .then((detectedVersion) => setVersion(detectedVersion || __APP_VERSION__))
      .catch(() => setVersion(__APP_VERSION__));

    const unsubscribeAvailable = window.desktopAPI.onUpdateAvailable(() => {
      setUpdateStatus('available');
    });

    const unsubscribeProgress = window.desktopAPI.onDownloadProgress?.((percent) => {
      setUpdateStatus('downloading');
      setDownloadPercent(percent);
    }) || null;

    const unsubscribeDownloaded = window.desktopAPI.onUpdateDownloaded(() => {
      setUpdateStatus('ready');
    });

    // HIER DIE ANPASSUNG: Wenn aktuell, nach 3 Sekunden ausblenden
    const unsubscribeNotAvailable = window.desktopAPI.onUpdateNotAvailable(() => {
      setUpdateStatus('up-to-date');

      // Timer starten, der das Banner nach 3 Sekunden verschwinden lässt
      setTimeout(() => {
        setUpdateStatus('hidden');
      }, 3000);
    });

    window.desktopAPI.send('check-updates');

    return () => {
      if (unsubscribeAvailable) unsubscribeAvailable();
      if (unsubscribeProgress) unsubscribeProgress();
      if (unsubscribeDownloaded) unsubscribeDownloaded();
      if (unsubscribeNotAvailable) unsubscribeNotAvailable();
    };
  } else {
    setUpdateStatus('hidden');
  }
}, []);

useEffect(() => {
  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      if (appDialog) {
        closeAppDialog(false);
        return;
      }
      if (fileViewer) return;
      // Fenster und Popups von innen nach außen schließen. Unterfenster mit
      // eigener ESC-Behandlung stoppen das Ereignis vorher selbst.
      if (chartDetailOpen) { setChartDetailOpen(false); return; }
      if (ordersExportPopupOpen) { setOrdersExportPopupOpen(false); return; }
      if (downloadFolderPopupOpen) { setDownloadFolderPopupOpen(false); return; }
      if (bauzeitenplanOpen) { setBauzeitenplanOpen(false); return; }
      if (winterdienstOpen) { setWinterdienstOpen(false); return; }
      if (notificationsOpen) { setNotificationsOpen(false); return; }
      if (settingsOpen) { setSettingsOpen(false); return; }
      // 1. Priorität: Offene Baustelle schließen, die Suche bleibt erhalten,
      // damit man wieder in der Trefferliste landet.
      if (selectedProject) {
        setSelectedProject(null);
        // Falls du eine 'mode' Variable nutzt, um zwischen Liste und Details zu switchen:
        if (typeof setMode === "function") setMode("list");
      }
      // 2. Priorität: Ohne offene Baustelle die Suche leeren
      else if (search !== "") {
        setSearch("");
      }

      // Optional: Filter zurücksetzen, falls gewünscht
      // setSelectedStatusFilters(["Alle"]);
      // setSelectedTypeFilters(["Alle"]);
    }
  };

  window.addEventListener("keydown", handleKeyDown);

  // Aufräumen, wenn die Komponente geschlossen wird
  return () => {
    window.removeEventListener("keydown", handleKeyDown);
  };
}, [search, selectedProject, appDialog, fileViewer, chartDetailOpen, ordersExportPopupOpen, downloadFolderPopupOpen, bauzeitenplanOpen, winterdienstOpen, notificationsOpen, settingsOpen]); // Diese Variablen muss der Hook "beobachten"

useEffect(() => {
  const map = mapRef.current;
  if (!map) return;

  // Logik: Wann soll die Karte ALLE Marker zeigen?
  // Wenn KEIN Projekt ausgewählt ist UND wir nicht im Erstellen-Modus sind
  if (!selectedProject && mode !== "create") {

    const validPoints = filteredProjects
      .filter(p => p.position?.lat && p.position?.lng)
      .map(p => [p.position.lat, p.position.lng]);

    if (validPoints.length > 0) {
      const bounds = L.latLngBounds(validPoints);

      // Wir erzwingen den Zoom
      map.invalidateSize();
      map.flyToBounds(bounds, {
        padding: [50, 50],
        maxZoom: 15,
        duration: 0.5
      });
    }
  }
}, [filteredProjects, selectedProject, mode]); // Triggert bei Suche ODER Schließen einer Baustelle

// Automatischer Abgleich beim Tab-Wechsel
useEffect(() => {
  if (activeTab === "Aufmaß") {
    setForm(prev => {
      // Nur initialisieren, wenn NOCH KEINE Masten im Aufmaß sind
      if (prev.aufmass?.masten?.length > 0) return prev;
      if (!prev.masten || prev.masten.length === 0) return prev;

      console.log("🔄 Initialisiere Aufmaß beim ersten Tab-Wechsel...");

      return {
        ...prev,
        aufmass: {
          allgemein: {
            ...DEFAULT_AUFMASS_ALLGEMEIN,
            ...(prev.aufmass?.allgemein || {}),
            nachkalkulation: {
              ...DEFAULT_NACHKALKULATION,
              ...(prev.aufmass?.allgemein?.nachkalkulation || {})
            }
          },
          masten: generiereAufmassDaten(prev.masten) // Hier unsere Funktion!
        }
      };
    });
  }
}, [activeTab]);

useEffect(() => {
  if (mode !== "detail" || !originalProject) return;

  const parseSafe = (data, fallback) => {
    if (!data) return fallback;
    if (typeof data === 'object') return data;
    try {
      const parsed = JSON.parse(data);
      if (typeof parsed === 'string') return parseSafe(parsed, fallback); // Falls doppelt stringifiziert
      return parsed;
    } catch (e) { return fallback; }
  };

  // 1. Normale Textfelder prüfen
  const fields = ['name', 'address', 'westnetz', 'type', 'status', 'statuses', 'pgk', 'notes', 'ab_hsw', 'ab_mueller'];
  const hasFieldChanges = fields.some(key => String(form[key] || "") !== String(originalProject[key] || ""));

  // 2. Masten und Leuchten der Planung prüfen
  const dbMasten = parseSafe(originalProject.masten, []);
  const dbLeuchten = parseSafe(originalProject.leuchten, []);
  const mastenChanged = JSON.stringify(form.masten) !== JSON.stringify(dbMasten);
  const leuchtenChanged = JSON.stringify(form.leuchten) !== JSON.stringify(dbLeuchten);

  // 3. 🔥 INTELLIGENTER AUFMAẞ-VERGLEICH (Immun gegen PocketBase-Key-Reihenfolge)
  const normalizeAufmass = (data) => {
    if (Array.isArray(data)) {
      return { allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN }, masten: data };
    }

    if (!data || typeof data !== 'object') {
      return { allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN }, masten: [] };
    }

    return {
      allgemein: {
        transport: data.allgemein?.transport || "",
        extraInfos: data.allgemein?.extraInfos || "",
        tatsaechlicheWerktage: data.allgemein?.tatsaechlicheWerktage || data.allgemein?.echteWerktage || "",
        einmessungWeggeschicktAm: data.allgemein?.einmessungWeggeschicktAm || "",
        materialbuchungErfolgtAm: data.allgemein?.materialbuchungErfolgtAm || "",
        proformaRechnungWeggeschicktAm: data.allgemein?.proformaRechnungWeggeschicktAm || "",
        nachkalkulation: {
          ...DEFAULT_NACHKALKULATION,
          ...(data.allgemein?.nachkalkulation || {}),
          gesamtHsw: data.allgemein?.nachkalkulation?.gesamtHsw || data.allgemein?.nachkalkulation?.summeHsw || data.allgemein?.summeHsw || "",
          gesamtMueller: data.allgemein?.nachkalkulation?.gesamtMueller || data.allgemein?.nachkalkulation?.summeMueller || data.allgemein?.summeMueller || "",
          subKosten: data.allgemein?.nachkalkulation?.subKosten || data.allgemein?.nachkalkulation?.fremdkosten || data.allgemein?.subKosten || data.allgemein?.fremdkosten || ""
        }
      },
      masten: Array.isArray(data.masten) ? data.masten : []
    };
  };

  const dbAufmass = normalizeAufmass(originalProject.aufmass);
  const stateAufmass = normalizeAufmass(form.aufmass);
  const aufmassChanged = JSON.stringify(stateAufmass) !== JSON.stringify(dbAufmass);

  // Gesamtergebnis ermitteln
  const hasChanges = hasFieldChanges || mastenChanged || leuchtenChanged || aufmassChanged;
  const currentSnapshot = getFormSnapshot(form);

  if (hasChanges && currentSnapshot !== lastSavedSnapshotRef.current && !isSavingRef.current) {
    const timer = setTimeout(() => {
      saveAction();
    }, 3000); // Wartet 3 Sekunden nach dem letzten Tastendruck

    return () => clearTimeout(timer);
  }
}, [form, originalProject, mode, canEditAnyProjectTab]);

const [isSaving, setIsSaving] = useState(false);
const isSavingRef = useRef(false);
const lastSavedSnapshotRef = useRef("");

const getFormSnapshot = (currentForm = form) => JSON.stringify({
  ...currentForm,
  masten: currentForm.masten || [],
  leuchten: currentForm.leuchten || [],
  aufmass: currentForm.aufmass || { allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN }, masten: [] },
  log: currentForm.log || []
});

const normalizeAufmass = (data) => {
  if (Array.isArray(data)) {
    return { allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN }, masten: data };
  }

  if (!data || typeof data !== 'object') {
    return { allgemein: { ...DEFAULT_AUFMASS_ALLGEMEIN }, masten: [] };
  }

  return {
    allgemein: {
      transport: data.allgemein?.transport || "",
      extraInfos: data.allgemein?.extraInfos || "",
      tatsaechlicheWerktage: data.allgemein?.tatsaechlicheWerktage || data.allgemein?.echteWerktage || "",
      einmessungWeggeschicktAm: data.allgemein?.einmessungWeggeschicktAm || "",
      materialbuchungErfolgtAm: data.allgemein?.materialbuchungErfolgtAm || "",
      proformaRechnungWeggeschicktAm: data.allgemein?.proformaRechnungWeggeschicktAm || "",
      nachkalkulation: {
        ...DEFAULT_NACHKALKULATION,
        ...(data.allgemein?.nachkalkulation || {}),
        gesamtHsw: data.allgemein?.nachkalkulation?.gesamtHsw || data.allgemein?.nachkalkulation?.summeHsw || data.allgemein?.summeHsw || "",
        gesamtMueller: data.allgemein?.nachkalkulation?.gesamtMueller || data.allgemein?.nachkalkulation?.summeMueller || data.allgemein?.summeMueller || "",
        subKosten: data.allgemein?.nachkalkulation?.subKosten || data.allgemein?.nachkalkulation?.fremdkosten || data.allgemein?.subKosten || data.allgemein?.fremdkosten || ""
      }
    },
    masten: Array.isArray(data.masten) ? data.masten : []
  };
};

  // --- AUTOSAVE EFFEKT ---
const saveAction = async () => {
  // 1. Guard: Verhindere mehrfache Ausführung & Abbruchbedingungen
  if (isSavingRef.current || !selectedProject?.id || mode !== "detail" || !canEditAnyProjectTab) return;
  isSavingRef.current = true;
  setIsSaving(true);

  try {
    const currentUser = pb.authStore.model?.email || "Unbekannter User";

    // Payload strikt auf bekannte Collection-Felder begrenzen und nur Felder
    // senden, die die Rolle bearbeiten darf (der Server prüft das ebenfalls,
    // pb_hooks/project_field_access.pb.js).
    // Wichtig: Kein leuchten-Feld senden (wurde in der Migration durch aufmass ersetzt).
    const mayEditAllgemein = canEditTab("Allgemein");
    const mayEditMasten = canEditTab("Masten");
    const mayEditAufmass = canEditTab("Aufmaß");
    const savedAufmass = normalizeAufmass(originalProject.aufmass);
    const formAufmass = normalizeAufmass(form.aufmass);
    let aufmassPayload = null;
    if (mayEditAufmass) {
      aufmassPayload = formAufmass;
      if (!can("nachkalkulation")) {
        aufmassPayload.allgemein.nachkalkulation = savedAufmass.allgemein.nachkalkulation;
      }
    } else if (mayEditMasten || mayEditAllgemein) {
      // Ohne Aufmaß-Recht nur die Werte übernehmen, die Masten (Werktage) und
      // Allgemein (Proforma-Datum beim Statuswechsel) mitpflegen.
      aufmassPayload = normalizeAufmass(originalProject.aufmass);
      if (mayEditMasten) {
        aufmassPayload.allgemein.tatsaechlicheWerktage = formAufmass.allgemein.tatsaechlicheWerktage;
      }
      if (mayEditAllgemein) {
        aufmassPayload.allgemein.proformaRechnungWeggeschicktAm = formAufmass.allgemein.proformaRechnungWeggeschicktAm;
      }
    }

    // Protokoll: genau das beschreiben, was gespeichert wird.
    const parseStoredList = (value) => {
      if (Array.isArray(value)) return value;
      if (typeof value === "string") {
        try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
      }
      return [];
    };
    const projectFieldValues = (source) => ({
      ...Object.fromEntries(Object.keys(PROJECT_FIELD_LABELS).map((key) => [key, String(source?.[key] || "")])),
      statuses: getProjectStatuses(source).join(", ")
    });
    const logChanges = [
      ...(mayEditAllgemein ? diffProjectFields(projectFieldValues(originalProject), projectFieldValues(form)) : []),
      ...(mayEditMasten ? diffMasten(parseStoredList(originalProject.masten), Array.isArray(form.masten) ? form.masten : []) : []),
      ...(aufmassPayload ? diffAufmass(savedAufmass, aufmassPayload) : [])
    ];
    const newLogEntry = createLogEntry({ user: currentUser, changes: logChanges });

    // Wenn wirklich gar nichts geändert wurde: Abbruch
    if (!newLogEntry) {
      setIsSaving(false);
      return;
    }

    const nextLog = appendLogEntry(form.log, newLogEntry);
    const logFitsPocketBaseField =
      new TextEncoder().encode(JSON.stringify(nextLog)).byteLength <= MAX_POCKETBASE_JSON_FIELD_BYTES;

    const payload = {
      ...(mayEditAllgemein ? {
        name: form.name || "",
        address: form.address || "",
        westnetz: form.westnetz || "",
        type: form.type || "Konzept",
        status: form.status || "Offen",
        statuses: getProjectStatuses(form),
        pgk: form.pgk || "",
        notes: form.notes || "",
        ab_hsw: form.ab_hsw || "",
        ab_mueller: form.ab_mueller || "",
        position: selectedPosition || originalProject?.position || null
      } : {}),
      ...(mayEditMasten ? { masten: Array.isArray(form.masten) ? form.masten : [] } : {}),
      ...(aufmassPayload ? { aufmass: aufmassPayload } : {}),
      ...(logFitsPocketBaseField ? { log: nextLog } : {})
    };

    // API Call
    let logSaved = logFitsPocketBaseField;
    let updatedRecord;
    try {
      updatedRecord = await pb.collection('projects').update(selectedProject.id, payload);
    } catch (err) {
      // Lehnt der Server nur das Protokoll ab (z. B. ältere Feldgrenze),
      // die Änderung trotzdem ohne Protokoll speichern.
      if (!("log" in payload) || !err?.response?.data?.log) throw err;
      const { log: _rejectedLog, ...payloadWithoutLog } = payload;
      updatedRecord = await pb.collection('projects').update(selectedProject.id, payloadWithoutLog);
      logSaved = false;
    }

    // ✅ JETZT DER WICHTIGE TEIL:
    // Wir nehmen den updatedRecord DIREKT aus der DB für unser originalProject.
    // KEIN Mapping, KEINE Berechnungen, KEINE Defaults hier einfügen!
    setOriginalProject(updatedRecord);
    lastSavedSnapshotRef.current = getFormSnapshot({
      ...form,
      log: updatedRecord.log,
      masten: form.masten || [],
      leuchten: form.leuchten || [],
      aufmass: normalizeAufmass(form.aufmass)
    });

    // Form Update (Logbuch aktualisieren, UI-Zustand beibehalten)
    setForm(prev => ({
      ...prev,
      log: updatedRecord.log
    }));

    if (setProjects) {
      setProjects(prev => prev.map(p => p.id === updatedRecord.id ? updatedRecord : p));
    }

    if (!Array.isArray(updatedRecord.statuses)) {
      setToast("⚠️ Mehrfachstatus nicht gespeichert: Datenbankfeld 'statuses' fehlt. PocketBase neu starten (Migration).");
      scheduleToastDismiss(6000);
      return;
    }

    setToast(logSaved
      ? "✅ Gespeichert"
      : "⚠️ Gespeichert, aber das Protokoll ist zu groß für den Server; diese Änderung wurde nicht protokolliert.");
    scheduleToastDismiss(logSaved ? 1500 : 6000);

  } catch (err) {
    const details = err?.response?.data || err?.data || err;
    console.error("Speicherfehler:", err);
    console.error("Speicherfehler Details:", details);
    setToast("❌ Fehler beim Speichern");
  } finally {
    isSavingRef.current = false;
    setIsSaving(false);
  }
};

  // --- ZURÜCK KNOPF LOGIK ---
  const handleBack = async () => {
    if (mode === "detail") {
      await saveAction();
    }

    setMode("list");
    // WICHTIG: Hier muss das Projekt auf null gesetzt werden,
    // damit deine Layout-Logik weiß, dass wir nicht mehr im Projekt-Detail sind.
    setSelectedProject(null);
    // Ref sofort leeren: Ein verspätetes Realtime-Event der eigenen Speicherung
    // darf das Projekt sonst wieder auswählen (Übersicht bliebe breit).
    selectedProjectRef.current = null;
  };

const deleteProject = async (id) => {
  // 1. Sicherheits-Check: Haben wir überhaupt eine ID?
  if (!id) {
    console.error("Löschen abgebrochen: Keine ID übergeben.");
    return;
  }

  // 2. Bestätigung vom User
  if (!await requestAppConfirmation("Möchtest du dieses Projekt wirklich unwiderruflich löschen?", "Projekt endgültig löschen?", id)) {
    return;
  }

  try {
    // 3. Lösch-Vorgang
    await pb.collection('projects').delete(id);

    // 4. UI-Update: Aus dem lokalen Array entfernen
    setProjects(prev => prev.filter(p => p.id !== id));

    // 5. Ansicht zurücksetzen
    setMode("list");
    setSelectedProject(null);

    setToast("🗑️ Projekt erfolgreich gelöscht");
    scheduleToastDismiss(2500);

  } catch (err) {
    // Falls das Projekt schon weg ist (404), behandeln wir es als Erfolg
    if (err.status === 404) {
      console.warn("Projekt existierte nicht mehr auf dem Server, entferne es lokal.");
      setProjects(prev => prev.filter(p => p.id !== id));
      setMode("list");
      setSelectedProject(null);
    } else {
      console.error("Fehler beim Löschen:", err);
      setToast("❌ Fehler beim Löschen");
      scheduleToastDismiss(3000);
    }
  }
};

const createProject = async () => {
  if (blockWhenOffline()) return;
  console.log("Speichern gestartet...");
  console.log("Aktuelle Position:", selectedPosition);
  console.log("Formular-Daten:", form);

  if (!selectedPosition) {
    setToast("Fehler: Keine Position ausgewählt!");
    return;
  }

  try {
    const formData = new FormData();

    // Texte hinzufügen
    formData.append('name', form.name || "Unbenanntes Projekt");
    formData.append('address', form.address || "");
    formData.append('status', form.status || "Offen");
    formData.append('statuses', JSON.stringify(getProjectStatuses(form)));
    formData.append('type', form.type || "Konzept");
    formData.append('westnetz', form.westnetz || "");
    formData.append('ab_hsw', form.ab_hsw || "");
    formData.append('ab_mueller', form.ab_mueller || "");
    formData.append('pgk', form.pgk || "");
    formData.append('notes', form.notes || "");

    // JSON-Felder hinzufügen
    formData.append('position', JSON.stringify(selectedPosition));
    formData.append('masten', JSON.stringify(form.masten || []));
    formData.append('log', JSON.stringify(form.log || []));
    formData.append('aufmass', JSON.stringify(normalizeAufmass(form.aufmass)));

    // Dateien hinzufügen
    if (tempFiles.length > 0) {
      formData.append('fileSecurityLevels', JSON.stringify(
        Object.fromEntries(tempFiles.map((file) => [
          file.name,
          Math.min(Number(file.securityLevel) || fileUploadSecurityLevel, effectiveSecurityLevel)
        ]))
      ));
      formData.append('fileFolders', JSON.stringify(
        Object.fromEntries(tempFiles.map((file) => [file.name, file.folderId || ""]))
      ));
      tempFiles.forEach((file) => {
        formData.append('files', file);
      });
    } else {
      formData.append('fileSecurityLevels', JSON.stringify({}));
      formData.append('fileFolders', JSON.stringify({}));
    }

    console.log("Sende Daten an PocketBase...");
    const record = await pb.collection('projects').create(formData);
    console.log("Erfolgreich gespeichert! Neuer Record:", record);

    // Alles zurücksetzen
    setTempFiles([]);
    setForm(emptyForm);
    setSelectedPosition(null);
    setMode("list");

    // Liste neu laden
    await loadProjects();

    setProjectToast("Baustelle gespeichert!", record.id);
    scheduleToastDismiss(3500);
  } catch (err) {
    console.error("PocketBase Speicherfehler:", err);
    setToast("Fehler: " + err.message);
  }
};

  const mastenSumme = (form.masten || []).reduce((a, m) => a + (Number(m.anzahl) || 0), 0);
  const mastenTypen = { stellen: 0, demontieren: 0, tausch: 0 };
  (form.masten || []).forEach((m) => {
    const typ = m.typ || "stellen";
    if (mastenTypen[typ] !== undefined) mastenTypen[typ] += Number(m.anzahl) || 0;
  });

  const leuchtenSumme = (form.leuchten || []).reduce((a, l) => a + (Number(l.anzahl) || 0), 0);
  const lumenSumme = (form.leuchten || []).reduce((a, l) => a + (Number(l.lumen) || 0) * (Number(l.anzahl) || 1), 0);

  const nachkalkulation = form.aufmass?.allgemein?.nachkalkulation || DEFAULT_NACHKALKULATION;
  const nachkalkStunden = parseNumberInput(nachkalkulation.stunden);
  const nachkalkGesamtHsw = parseNumberInput(nachkalkulation.gesamtHsw);
  const nachkalkGesamtMueller = parseNumberInput(nachkalkulation.gesamtMueller);
  const nachkalkSubKosten = parseNumberInput(nachkalkulation.subKosten);
  const nachkalkGesamtBrutto = nachkalkGesamtHsw + nachkalkGesamtMueller;
  const nachkalkGesamt = nachkalkGesamtBrutto - nachkalkSubKosten;
  const stundenlohnKombiniert = nachkalkStunden > 0 ? nachkalkGesamt / nachkalkStunden : 0;
  const stundenlohnDiffMin = stundenlohnKombiniert - MIN_HOURLY_RATE;
  const stundenlohnDiffNormal = stundenlohnKombiniert - NORMAL_HOURLY_RATE;
  const stundenlohnDiffVeryGood = stundenlohnKombiniert - VERY_GOOD_HOURLY_RATE;
  const minTargetGesamt = nachkalkStunden * MIN_HOURLY_RATE;
  const maxTargetGesamt = nachkalkStunden * VERY_GOOD_HOURLY_RATE;
  const gesamtDiffToMin = nachkalkGesamt - minTargetGesamt;
  const gesamtDiffToMax = nachkalkGesamt - maxTargetGesamt;
  const stundenlohnStatus = nachkalkStunden <= 0
    ? "Keine Stunden erfasst"
    : stundenlohnKombiniert < MIN_HOURLY_RATE
      ? `Schlecht (unter Minimum ${MIN_HOURLY_RATE.toFixed(2)} EUR/h)`
      : stundenlohnKombiniert < NORMAL_HOURLY_RATE
        ? `Schlecht (bis Normal ${NORMAL_HOURLY_RATE.toFixed(2)} EUR/h)`
        : stundenlohnKombiniert < VERY_GOOD_HOURLY_RATE
          ? `Gut (ab ${NORMAL_HOURLY_RATE.toFixed(2)} EUR/h)`
          : `Sehr gut (ab ${VERY_GOOD_HOURLY_RATE.toFixed(2)} EUR/h)`;

  const detectCityFromAddress = (address = "") => {
    const text = String(address || "").toLowerCase();
    if (text.includes("meschede")) return "Meschede";
    if (text.includes("olsberg")) return "Olsberg";
    if (text.includes("bestwig")) return "Bestwig";
    return "Sonstige";
  };

  const parseProjectAufmassStats = (project) => {
    let parsed = project?.aufmass;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch (e) {
        parsed = null;
      }
    }

    if (Array.isArray(parsed)) {
      const actionCounts = countMastActions(parsed);
      return { stunden: 0, gesamtHsw: 0, gesamtMueller: 0, subKosten: 0, gesamtBrutto: 0, gesamt: 0, hourlyRate: 0, proformaRechnungWeggeschicktAm: "", ...actionCounts };
    }

    const nachkalk = parsed?.allgemein?.nachkalkulation || {};
    const proformaRechnungWeggeschicktAm = parsed?.allgemein?.proformaRechnungWeggeschicktAm || "";
    const stunden = parseNumberInput(nachkalk.stunden);
    const sumHsw = parseNumberInput(nachkalk.gesamtHsw || nachkalk.summeHsw || parsed?.allgemein?.summeHsw);
    const sumMueller = parseNumberInput(nachkalk.gesamtMueller || nachkalk.summeMueller || parsed?.allgemein?.summeMueller);
    const subKosten = parseNumberInput(nachkalk.subKosten || nachkalk.fremdkosten || parsed?.allgemein?.subKosten || parsed?.allgemein?.fremdkosten);
    const gesamtBrutto = sumHsw + sumMueller;
    const gesamt = gesamtBrutto - subKosten;
    const hourlyRate = stunden > 0 ? gesamt / stunden : 0;
    const actionCounts = countMastActions(parsed?.masten || []);
    return { stunden, gesamtHsw: sumHsw, gesamtMueller: sumMueller, subKosten, gesamtBrutto, gesamt, hourlyRate, proformaRechnungWeggeschicktAm, ...actionCounts };
  };

  const parseProjectPosition = (project) => {
    const rawPosition = project?.position;
    let parsedPosition = rawPosition;

    if (typeof rawPosition === 'string') {
      try {
        parsedPosition = JSON.parse(rawPosition);
      } catch (e) {
        parsedPosition = null;
      }
    }

    const lat = Number(parsedPosition?.lat);
    const lng = Number(parsedPosition?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { lat: null, lng: null };
    return { lat, lng };
  };

  const analyticsRowsAllTypesBase = projects.map((p) => {
    const stats = parseProjectAufmassStats(p);
    const position = parseProjectPosition(p);
    const reportingDate = resolveMonthlyReportingDate(stats.proformaRechnungWeggeschicktAm, p.created);
    return {
      id: p.id,
      name: p.name || "Unbenannt",
      type: p.type || "Unbekannt",
      status: p.status || "",
      city: detectCityFromAddress(p.address),
      abHsw: String(p.ab_hsw || "").trim() || "-",
      abMueller: String(p.ab_mueller || "").trim() || "-",
      reportingDate,
      lat: position.lat,
      lng: position.lng,
      ...stats
    };
  }).filter((row) => row.stunden > 0);

  const analyticsRowsBase = analyticsRowsAllTypesBase
    .filter((row) => !isExcludedFromNachkalk(row.type));

  const normalizeDateFilterInputToISO = (value) => {
    const raw = String(value || "").trim();
    if (!raw) return "";

    const dot = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (dot) return `${dot[3]}-${dot[2]}-${dot[1]}`;

    const slash = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (slash) return `${slash[3]}-${slash[2]}-${slash[1]}`;

    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return raw;

    return "";
  };

  const settingsDateFromISO = normalizeDateFilterInputToISO(settingsDateFrom);
  const settingsDateToISO = normalizeDateFilterInputToISO(settingsDateTo);

  const analyticsRows = analyticsRowsBase
    .filter((row) => settingsTypeFilter === "Alle" || row.type === settingsTypeFilter)
    .filter((row) => !settingsDateFromISO || (row.reportingDate && row.reportingDate >= settingsDateFromISO))
    .filter((row) => !settingsDateToISO || (row.reportingDate && row.reportingDate <= settingsDateToISO))
    .sort((a, b) => {
      if (settingsSortBy === "hourly-desc") return b.hourlyRate - a.hourlyRate;
      if (settingsSortBy === "hourly-asc") return a.hourlyRate - b.hourlyRate;
      const dateOrder = (a.reportingDate || "").localeCompare(b.reportingDate || "");
      return settingsSortBy === "date-asc" ? dateOrder : -dateOrder;
    });

  const analyticsRowsByTypeChart = analyticsRowsAllTypesBase
    .filter((row) => settingsTypeFilter === "Alle" || row.type === settingsTypeFilter)
    .filter((row) => !settingsDateFromISO || (row.reportingDate && row.reportingDate >= settingsDateFromISO))
    .filter((row) => !settingsDateToISO || (row.reportingDate && row.reportingDate <= settingsDateToISO));

  const monthlyDifferenceRows = analyticsRowsBase
    .filter((row) => settingsTypeFilter === "Alle" || row.type === settingsTypeFilter)
    .filter((row) => !settingsDateFromISO || (row.reportingDate && row.reportingDate >= settingsDateFromISO))
    .filter((row) => !settingsDateToISO || (row.reportingDate && row.reportingDate <= settingsDateToISO));

  const yearlyDifferenceRows = analyticsRowsBase
    .filter((row) => settingsTypeFilter === "Alle" || row.type === settingsTypeFilter);

  const getWeightedHourlyRate = (rows = []) => {
    const totals = rows.reduce((acc, row) => {
      const stunden = Number(row?.stunden) || 0;
      if (stunden <= 0) return acc;
      acc.totalHours += stunden;
      acc.totalNet += Number(row?.gesamt) || 0;
      return acc;
    }, { totalHours: 0, totalNet: 0 });

    return totals.totalHours > 0 ? totals.totalNet / totals.totalHours : 0;
  };

  const overviewAverageRate = getWeightedHourlyRate(analyticsRows);
  const overviewProfitabelCount = analyticsRows.filter((item) => item.hourlyRate >= NORMAL_HOURLY_RATE).length;
  const overviewVeryGoodCount = analyticsRows.filter((item) => item.hourlyRate >= VERY_GOOD_HOURLY_RATE).length;
  const totalMontageCount = analyticsRows.reduce((sum, item) => sum + (item.montageCount || 0), 0);
  const totalDemontageCount = analyticsRows.reduce((sum, item) => sum + (item.demontageCount || 0), 0);
  const overviewMaxRate = Math.max(1, ...analyticsRows.map((item) => item.hourlyRate));
  const defaultTypeOptions = ["Konzept", "Anfahrschaden", "LK-Tausch", "Sonstiges"];
  const analyticsTypeOptions = [
    "Alle",
    ...Array.from(
      new Set([
        ...defaultTypeOptions,
        ...projects.map((p) => p.type).filter((type) => type && !isExcludedFromNachkalk(type))
      ])
    )
  ];

  useEffect(() => {
    if (isExcludedFromNachkalk(settingsTypeFilter)) {
      setSettingsTypeFilter("Alle");
    }
  }, [settingsTypeFilter]);

  const parseLogDateTime = (value) => {
    if (!value) return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;

    const raw = String(value).trim();
    if (!raw) return null;

    // Deutsches Format zuerst, sonst interpretiert new Date() "dd.mm.yyyy" als mm.dd.yyyy.
    const m = raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?/);
    if (!m) {
      const direct = new Date(raw);
      return Number.isNaN(direct.getTime()) ? null : direct;
    }

    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    const hour = Number(m[4] || 0);
    const minute = Number(m[5] || 0);
    const parsed = new Date(year, month - 1, day, hour, minute);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  };

  const PROFORMA_STATUS = "Proforma Müller";
  const isProformaStatus = (value) => {
    const text = String(value || "").toLowerCase();
    return text.includes("proforma");
  };

  const normalizeDateForFilter = (value) => {
    const normalized = normalizeDateValue(value);
    const parsed = parseLogDateTime(normalized);
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : "";
  };

  const getProformaSentTimestampFromAufmass = (project) => {
    let parsedAufmass = project?.aufmass;
    if (typeof parsedAufmass === 'string') {
      try {
        parsedAufmass = JSON.parse(parsedAufmass);
      } catch (e) {
        parsedAufmass = null;
      }
    }

    const value = parsedAufmass?.allgemein?.proformaRechnungWeggeschicktAm;
    return parseLogDateTime(value);
  };

  const ordersExportDateFromISO = normalizeDateForFilter(ordersExportDateFrom);
  const ordersExportDateToISO = normalizeDateForFilter(ordersExportDateTo);

  const orderExportTypeOptions = [
    "Alle",
    ...Array.from(new Set([
      "Konzept",
      "Anfahrschaden",
      "Störung",
      "LK-Tausch",
      "Sonstiges",
      ...projects.map((p) => p.type).filter(Boolean)
    ]))
  ].map((value) => ({ value, label: value }));

  const orderExportStatusOptions = [
    "Alle",
    ...Array.from(new Set([
      "Offen",
      "Geplant",
      "Klärung",
      "Westnetznummer fehlt",
      "In Bearbeitung",
      "Fertig für Abrechnung",
      "Proforma Müller",
      "Proforma HSW",
      "Proforma WN",
      "Abgerechnet",
      ...projects.flatMap((p) => getProjectStatuses(p))
    ]))
  ].map((value) => ({ value, label: value }));

  const openOrdersExportPopup = () => {
    setOrdersExportTypeFilter(["Alle"]);
    setOrdersExportStatusFilter(["Alle"]);
    setOrdersExportTypeFilterOpen(false);
    setOrdersExportStatusFilterOpen(false);
    setOrdersExportDateFrom(getCurrentYearStartDateString());
    setOrdersExportDateTo(getTodayDateString());
    setOrdersExportSelectedFields([...DEFAULT_ORDER_EXPORT_FIELDS]);
    setOrdersExportPopupOpen(true);
  };

  const parseProjectMasten = (project) => {
    const raw = project?.masten;
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    }
    return [];
  };

  const parseProjectAufmassAllgemein = (project) => {
    let rawAufmass = project?.aufmass;

    if (typeof rawAufmass === 'string') {
      try {
        rawAufmass = JSON.parse(rawAufmass);
      } catch (e) {
        rawAufmass = null;
      }
    }

    if (!rawAufmass || Array.isArray(rawAufmass) || typeof rawAufmass !== 'object') {
      return {};
    }

    return rawAufmass?.allgemein || {};
  };

  const getProjectActualWorkDays = (project) => {
    const aufmassAllgemein = parseProjectAufmassAllgemein(project);
    return parseNumberInput(aufmassAllgemein?.tatsaechlicheWerktage || aufmassAllgemein?.echteWerktage);
  };

  const estimateFullDaysFromActionCounts = ({ mastenMontage = 0, mastenTausch = 0, mastenDemontage = 0 } = {}) => {
    const estimatedDaysRaw =
      (mastenMontage / MAST_OUTPUT_PER_DAY.montage) +
      (mastenTausch / MAST_OUTPUT_PER_DAY.tausch) +
      (mastenDemontage / MAST_OUTPUT_PER_DAY.demontage);
    return Math.ceil(estimatedDaysRaw);
  };

  function countProjectMastActionsDetailed(masten = []) {
    let mastenMontage = 0;
    let mastenTausch = 0;
    let mastenDemontage = 0;

    masten.forEach((mast) => {
      const action = String(mast?.aktion || mast?.typ || "").toLowerCase();

      if (action.includes("tausch")) {
        mastenTausch += 1;
      } else if (action.includes("demont")) {
        mastenDemontage += 1;
      } else if (action.includes("montage")) {
        mastenMontage += 1;
      }
    });

    return { mastenMontage, mastenTausch, mastenDemontage };
  }

  const historicalTimeCalibration = projects.reduce((acc, project) => {
    if (!isKonzeptProjectType(project?.type)) return acc;
    if (!project?.id || project.id === selectedProject?.id) return acc;

    const masten = parseProjectMasten(project);
    const actionCounts = countProjectMastActionsDetailed(masten);
    const estimatedDays = estimateFullDaysFromActionCounts(actionCounts);
    const actualDays = getProjectActualWorkDays(project);

    if (estimatedDays <= 0 || actualDays <= 0) return acc;

    acc.ratioSum += actualDays / estimatedDays;
    acc.sampleCount += 1;
    return acc;
  }, { ratioSum: 0, sampleCount: 0 });

  const dynamicTimeFactorRaw = historicalTimeCalibration.sampleCount > 0
    ? historicalTimeCalibration.ratioSum / historicalTimeCalibration.sampleCount
    : 1;
  const dynamicTimeFactor = Math.min(2.5, Math.max(0.5, dynamicTimeFactorRaw));

  const BZP_ALLOWED_STATUSES = new Set(["offen", "geplant", "in bearbeitung"]);
  const BZP_EXCLUDED_STATUSES = new Set(["klärung"]);
  const bzpProjectRows = projects
    .filter((project) => {
      const statuses = getProjectStatuses(project).map((status) => status.trim().toLowerCase());
      return !statuses.some((status) => BZP_EXCLUDED_STATUSES.has(status))
        && statuses.some((status) => BZP_ALLOWED_STATUSES.has(status));
    })
    .map((project) => {
      const isKonzept = isKonzeptProjectType(project?.type);
      const masten = parseProjectMasten(project);
      const { mastenMontage, mastenTausch, mastenDemontage } = countProjectMastActionsDetailed(masten);
      const relevantMastenCount = mastenMontage + mastenTausch + mastenDemontage;
      const estimatedFullDays = estimateFullDaysFromActionCounts({ mastenMontage, mastenTausch, mastenDemontage });
      const adjustedFullDays = isKonzept && relevantMastenCount > 0 ? Math.max(1, Math.ceil(estimatedFullDays * dynamicTimeFactor)) : 0;
      const workDays = isKonzept && adjustedFullDays > 0 ? adjustedFullDays : 1;
      const scheduledWorkDays = scheduleEntries
        .filter((entry) => entry.project === project.id)
        .reduce((sum, entry) => sum + countWorkDaysInclusive(new Date(entry.start_date), new Date(entry.end_date)), 0);
      return {
        id: project.id,
        name: project?.name || "(ohne Namen)",
        address: project?.address || "",
        type: project?.type || "Ohne Auftragstyp",
        isKonzept,
        status: getProjectStatuses(project).join(", "),
        statuses: getProjectStatuses(project),
        created: project?.created || "",
        workDays,
        zeitbedarfWeeks: adjustedFullDays > 0 ? Number((adjustedFullDays / WORK_DAYS_PER_WEEK).toFixed(2)) : 0,
        scheduledWorkDays,
        remainingWorkDays: Math.max(0, workDays - scheduledWorkDays)
      };
    });

  const ordersExportRows = projects
    .map((project) => {
      const masten = parseProjectMasten(project);
      const { mastenMontage, mastenTausch, mastenDemontage } = countProjectMastActionsDetailed(masten);
      const aufmassStats = parseProjectAufmassStats(project);
      const aufmassAllgemein = parseProjectAufmassAllgemein(project);
      const createdAt = project?.created ? new Date(project.created) : null;
      const updatedAt = project?.updated ? new Date(project.updated) : null;
      const createdDateISO = createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt.toISOString().slice(0, 10) : "";
      const isKonzeptProject = isKonzeptProjectType(project?.type);
      const estimatedFullDays = estimateFullDaysFromActionCounts({ mastenMontage, mastenTausch, mastenDemontage });
      const adjustedFullDays = isKonzeptProject ? Math.ceil(estimatedFullDays * dynamicTimeFactor) : 0;
      const relevantMastenCount = mastenMontage + mastenTausch + mastenDemontage;
      const estimatedWeeks = Number((adjustedFullDays / WORK_DAYS_PER_WEEK).toFixed(2));
      const actualWorkDays = getProjectActualWorkDays(project);

      return {
        id: project?.id,
        name: project?.name || "",
        type: project?.type || "",
        status: getProjectStatuses(project).join(", "),
        statuses: getProjectStatuses(project),
        createdDateISO,
        createdDate: createdAt && !Number.isNaN(createdAt.getTime()) ? formatDateToDDMMYYYY(createdAt) : "",
        updatedDate: updatedAt && !Number.isNaN(updatedAt.getTime()) ? formatDateToDDMMYYYY(updatedAt) : "",
        address: project?.address || "",
        westnetz: project?.westnetz || "",
        pgk: project?.pgk || "",
        ab_hsw: project?.ab_hsw || "",
        ab_mueller: project?.ab_mueller || "",
        zeitbedarf: isKonzeptProject && relevantMastenCount > 0 ? estimatedWeeks : "",
        tatsaechlicheWerktage: actualWorkDays > 0 ? Number(actualWorkDays.toFixed(2)) : "",
        mastenTotal: masten.length,
        mastenMontage,
        mastenTausch,
        mastenDemontage,
        einmessungWeggeschicktAm: normalizeDateValue(aufmassAllgemein?.einmessungWeggeschicktAm || ""),
        materialbuchungErfolgtAm: normalizeDateValue(aufmassAllgemein?.materialbuchungErfolgtAm || ""),
        proformaRechnungWeggeschicktAm: normalizeDateValue(aufmassAllgemein?.proformaRechnungWeggeschicktAm || ""),
        stunden: Number((aufmassStats?.stunden || 0).toFixed(2)),
        hourlyRate: Number((aufmassStats?.hourlyRate || 0).toFixed(2)),
        gesamtHsw: Number((aufmassStats?.gesamtHsw || 0).toFixed(2)),
        gesamtMueller: Number((aufmassStats?.gesamtMueller || 0).toFixed(2)),
        subKosten: Number((aufmassStats?.subKosten || 0).toFixed(2)),
        gesamt: Number((aufmassStats?.gesamt || 0).toFixed(2)),
        notes: project?.notes || ""
      };
    })
    .filter((row) => ordersExportTypeFilter.includes("Alle") || ordersExportTypeFilter.length === 0 || ordersExportTypeFilter.includes(row.type))
    .filter((row) => ordersExportStatusFilter.includes("Alle") || ordersExportStatusFilter.length === 0 || row.statuses.some((status) => ordersExportStatusFilter.includes(status)))
    .filter((row) => !ordersExportDateFromISO || (row.createdDateISO && row.createdDateISO >= ordersExportDateFromISO))
    .filter((row) => !ordersExportDateToISO || (row.createdDateISO && row.createdDateISO <= ordersExportDateToISO));

  const toggleOrdersExportField = (key) => {
    setOrdersExportSelectedFields((prev) => {
      if (prev.includes(key)) {
        return prev.filter((item) => item !== key);
      }
      return [...prev, key];
    });
  };

  const selectAllOrdersExportFields = () => {
    setOrdersExportSelectedFields([...DEFAULT_ORDER_EXPORT_FIELDS]);
  };

  const clearOrdersExportFields = () => {
    setOrdersExportSelectedFields([]);
  };

  const exportOrdersToExcel = async () => {
    if (ordersExportRows.length === 0) {
      setToast("Keine Aufträge im gewählten Filter gefunden");
      scheduleToastDismiss(2500);
      return;
    }

    const selectedFields = ORDER_EXPORT_FIELD_OPTIONS.filter((field) => ordersExportSelectedFields.includes(field.key));
    if (selectedFields.length === 0) {
      setToast("Bitte mindestens ein Feld für den Export auswählen");
      scheduleToastDismiss(2500);
      return;
    }

    const rows = ordersExportRows.map((row) => {
      const exportRow = {};
      selectedFields.forEach((field) => {
        exportRow[field.label] = row[field.key] ?? "";
      });
      return exportRow;
    });

    let XLSX;
    try {
      XLSX = await import('xlsx');
    } catch (error) {
      console.error("Excel-Export konnte nicht geladen werden:", error);
      setToast("❌ Excel-Export konnte nicht geladen werden");
      scheduleToastDismiss(2500);
      return;
    }

    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet['!cols'] = selectedFields.map((field) => ({ wch: field.width || 16 }));
    XLSX.utils.book_append_sheet(workbook, sheet, 'Aufträge');

    const filterSheetRows = [
      { Filter: 'Typ', Wert: ordersExportTypeFilter },
      { Filter: 'Status', Wert: ordersExportStatusFilter },
      { Filter: 'Von Datum', Wert: normalizeDateValue(ordersExportDateFrom) || '-' },
      { Filter: 'Bis Datum', Wert: normalizeDateValue(ordersExportDateTo) || '-' },
      { Filter: 'Ausgewählte Felder', Wert: selectedFields.map((field) => field.label).join(', ') },
      { Filter: 'Anzahl Aufträge', Wert: ordersExportRows.length }
    ];
    const filterSheet = XLSX.utils.json_to_sheet(filterSheetRows);
    filterSheet['!cols'] = [{ wch: 24 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(workbook, filterSheet, 'Filter');

    const fromPart = normalizeDateValue(ordersExportDateFrom) || 'alle';
    const toPart = normalizeDateValue(ordersExportDateTo) || 'heute';
    XLSX.writeFile(workbook, `Auftraege_Export_${fromPart}_bis_${toPart}.xlsx`);

    setToast(`✅ Auftrags-Export erstellt (${ordersExportRows.length} Aufträge)`);
    scheduleToastDismiss(2200);
    setOrdersExportPopupOpen(false);
  };

  useEffect(() => {
    localStorage.setItem('proforma_reminder_days', String(proformaReminderDays));
  }, [proformaReminderDays]);

  useEffect(() => {
    if (!window.desktopAPI?.getDownloadFolder) return;
    window.desktopAPI.getDownloadFolder()
      .then((result) => setDownloadFolder(result?.path || ""))
      .catch((error) => {
        console.error("Download-Speicherort konnte nicht geladen werden:", error);
        setDownloadFolderError("Der Speicherort konnte nicht geladen werden.");
      });
  }, []);

  useEffect(() => {
    localStorage.setItem('settings_company_lat', String(settingsCompanyLat || ''));
  }, [settingsCompanyLat]);

  useEffect(() => {
    localStorage.setItem('settings_company_lng', String(settingsCompanyLng || ''));
  }, [settingsCompanyLng]);

  useEffect(() => {
    localStorage.setItem('settings_cluster_enabled', String(settingsClusterEnabled));
  }, [settingsClusterEnabled]);

  useEffect(() => {
    localStorage.setItem('settings_heat_radius', String(settingsHeatRadius));
  }, [settingsHeatRadius]);

  useEffect(() => {
    localStorage.setItem('settings_heat_blur', String(settingsHeatBlur));
  }, [settingsHeatBlur]);

  useEffect(() => {
    localStorage.setItem('settings_geo_overlay_mode', String(settingsGeoOverlayMode || 'heat'));
  }, [settingsGeoOverlayMode]);

  useEffect(() => {
    localStorage.setItem('settings_geo_cell_size_km', String(settingsGeoCellSizeKm));
  }, [settingsGeoCellSizeKm]);

  useEffect(() => {
    localStorage.setItem('settings_offline_storage_mb', String(offlineStorageMb));
    setOfflineStorageInput(String(offlineStorageMb));
  }, [offlineStorageMb]);

  useEffect(() => {
    localStorage.setItem('settings_offline_statuses', JSON.stringify(offlineStatuses));
  }, [offlineStatuses]);

  // Geräteübergreifende Synchronisierung der Einstellungen über PocketBase (user_settings)
  const buildSettingsPayload = (source) => ({
    proformaReminderDays: Number(source.proformaReminderDays),
    ...getReminderSettings(source),
    companyLat: String(source.companyLat ?? ''),
    companyLng: String(source.companyLng ?? ''),
    clusterEnabled: source.clusterEnabled !== false && source.clusterEnabled !== 'false',
    heatRadius: Number(source.heatRadius),
    heatBlur: Number(source.heatBlur),
    geoOverlayMode: String(source.geoOverlayMode || 'heat'),
    geoCellSizeKm: Number(source.geoCellSizeKm),
    tooltipsEnabled: source.tooltipsEnabled !== false && source.tooltipsEnabled !== 'false',
    offlineStorageMb: normalizeOfflineStorageMb(source.offlineStorageMb),
    offlineStatuses: normalizeOfflineStatuses(source.offlineStatuses, STATUS_ORDER)
  });
  const currentSettingsPayload = buildSettingsPayload({
    proformaReminderDays,
    proformaReminderEnabled,
    statusReminderEnabled,
    companyLat: settingsCompanyLat,
    companyLng: settingsCompanyLng,
    clusterEnabled: settingsClusterEnabled,
    heatRadius: settingsHeatRadius,
    heatBlur: settingsHeatBlur,
    geoOverlayMode: settingsGeoOverlayMode,
    geoCellSizeKm: settingsGeoCellSizeKm,
    tooltipsEnabled,
    offlineStorageMb,
    offlineStatuses
  });
  const currentSettingsJson = JSON.stringify(currentSettingsPayload);
  const settingsPayloadRef = useRef(currentSettingsPayload);
  settingsPayloadRef.current = currentSettingsPayload;
  const settingsUserIdRef = useRef(user?.id);
  settingsUserIdRef.current = user?.id;
  const settingsRecordIdRef = useRef(null);
  const settingsSyncedJsonRef = useRef(null);
  const [settingsSyncReadyFor, setSettingsSyncReadyFor] = useState(null);
  const [reminderSettingsLoadedFor, setReminderSettingsLoadedFor] = useState(null);
  const [settingsSyncError, setSettingsSyncError] = useState("");

  useEffect(() => {
    const userId = user?.id;
    let active = true;
    let unsubscribe;
    const collection = pb.collection('user_settings');
    settingsRecordIdRef.current = null;
    settingsSyncedJsonRef.current = null;
    setSettingsSyncReadyFor(null);
    setReminderSettingsLoadedFor(null);
    setSettingsSyncError("");
    setProformaReminderEnabled(true);
    setStatusReminderEnabled(true);
    if (!userId) {
      setTooltipsEnabled(true);
      return undefined;
    }
    setTooltipsEnabled(true);

    const applyRemote = (data) => {
      if (!data || typeof data !== 'object') return;
      const merged = buildSettingsPayload({
        ...settingsPayloadRef.current,
        ...data,
        ...getReminderSettings(data),
        tooltipsEnabled: Object.prototype.hasOwnProperty.call(data, 'tooltipsEnabled')
          ? data.tooltipsEnabled
          : true
      });
      const valid = (value, fallback) => (Number.isFinite(value) ? value : fallback);
      const current = settingsPayloadRef.current;
      merged.proformaReminderDays = valid(merged.proformaReminderDays, current.proformaReminderDays);
      merged.heatRadius = valid(merged.heatRadius, current.heatRadius);
      merged.heatBlur = valid(merged.heatBlur, current.heatBlur);
      merged.geoCellSizeKm = valid(merged.geoCellSizeKm, current.geoCellSizeKm);
      merged.offlineStorageMb = normalizeOfflineStorageMb(data.offlineStorageMb, current.offlineStorageMb);
      merged.offlineStatuses = normalizeOfflineStatuses(data.offlineStatuses, STATUS_ORDER, current.offlineStatuses);
      settingsSyncedJsonRef.current = JSON.stringify(merged);
      setProformaReminderDays(merged.proformaReminderDays);
      setProformaReminderEnabled(merged.proformaReminderEnabled);
      setStatusReminderEnabled(merged.statusReminderEnabled);
      setSettingsCompanyLat(merged.companyLat);
      setSettingsCompanyLng(merged.companyLng);
      setSettingsClusterEnabled(merged.clusterEnabled);
      setSettingsHeatRadius(merged.heatRadius);
      setSettingsHeatBlur(merged.heatBlur);
      setSettingsGeoOverlayMode(merged.geoOverlayMode);
      setSettingsGeoCellSizeKm(merged.geoCellSizeKm);
      setTooltipsEnabled(merged.tooltipsEnabled);
      setOfflineStorageMb(merged.offlineStorageMb);
      setOfflineStatuses(merged.offlineStatuses);
    };

    const init = async () => {
      try {
        const records = await collection.getFullList({ filter: `user = "${userId}"`, requestKey: null });
        if (!active) return;
        if (records[0]) {
          settingsRecordIdRef.current = records[0].id;
          applyRemote(records[0].data);
        }
        unsubscribe = await collection.subscribe('*', (event) => {
          if (!active) return;
          const record = event?.record;
          if (!record || record.user !== userId) return;
          if (event.action === 'delete') {
            if (settingsRecordIdRef.current === record.id) settingsRecordIdRef.current = null;
            return;
          }
          settingsRecordIdRef.current = record.id;
          if (JSON.stringify(buildSettingsPayload({ ...settingsPayloadRef.current, ...record.data, ...getReminderSettings(record.data) })) === settingsSyncedJsonRef.current) return;
          applyRemote(record.data);
        });
        if (!active) {
          unsubscribe();
          return;
        }
        setSettingsSyncReadyFor(userId);
        setReminderSettingsLoadedFor(userId);
      } catch (error) {
        if (active) {
          console.error('Einstellungen konnten nicht synchronisiert werden:', error);
          // Offline kein Fehlerhinweis; nach dem Wiederverbinden wird erneut synchronisiert.
          if (!isNetworkError(error)) setSettingsSyncError("Einstellungen konnten nicht synchronisiert werden.");
          setReminderSettingsLoadedFor(userId);
        }
      }
    };
    init();

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, [user?.id, reconnectCount]);

  useEffect(() => {
    const userId = user?.id;
    if (!userId || settingsSyncReadyFor !== userId) return undefined;
    if (settingsSyncedJsonRef.current === currentSettingsJson) return undefined;

    let active = true;
    const timer = window.setTimeout(async () => {
      const collection = pb.collection('user_settings');
      const payload = settingsPayloadRef.current;
      const json = JSON.stringify(payload);
      let recordId = settingsRecordIdRef.current;
      try {
        if (recordId) {
          try {
            await collection.update(recordId, { user: userId, data: payload }, { requestKey: null });
          } catch (error) {
            if (error?.status !== 404) throw error;
            if (settingsUserIdRef.current !== userId) return;
            // Datensatz per Filter neu suchen, bevor ein neuer angelegt wird (Unique-Index auf user)
            const existing = await collection.getFullList({ filter: `user = "${userId}"`, requestKey: null });
            if (settingsUserIdRef.current !== userId) return;
            recordId = existing[0]?.id || null;
            settingsRecordIdRef.current = recordId;
            if (recordId) {
              await collection.update(recordId, { user: userId, data: payload }, { requestKey: null });
            }
          }
        }
        if (settingsUserIdRef.current !== userId) return;
        if (!recordId) {
          const record = await collection.create({ user: userId, data: payload }, { requestKey: null });
          if (settingsUserIdRef.current !== userId) return;
          settingsRecordIdRef.current = record.id;
        }
        if (active) {
          settingsSyncedJsonRef.current = json;
          setSettingsSyncError("");
        }
      } catch (error) {
        console.error('Einstellungen konnten nicht gespeichert werden:', error);
        if (active) setSettingsSyncError("Einstellungen konnten nicht gespeichert werden.");
      }
    }, 600);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [currentSettingsJson, settingsSyncReadyFor, user?.id]);

  const exportAnalyticsToExcel = async () => {
    if (analyticsRows.length === 0 && monthlyDifferenceRows.length === 0 && yearlyDifferenceRows.length === 0) {
      setToast("Keine Daten fuer Excel-Export vorhanden");
      scheduleToastDismiss(2200);
      return;
    }

    let XLSX;
    try {
      XLSX = await import('xlsx');
    } catch (error) {
      console.error("Excel-Export konnte nicht geladen werden:", error);
      setToast("❌ Excel-Export konnte nicht geladen werden");
      scheduleToastDismiss(2500);
      return;
    }

    const workbook = XLSX.utils.book_new();

    const exportRows = analyticsRows.map((item) => {
      const differences = calculateNetDifferences(
        item.gesamt,
        item.stunden,
        MIN_HOURLY_RATE,
        VERY_GOOD_HOURLY_RATE
      );
      return {
        Projekt: item.name,
        Typ: item.type,
        Stadt: item.city,
        "Proforma-/Erstellungsdatum": item.reportingDate
          ? `${item.reportingDate.slice(8, 10)}.${item.reportingDate.slice(5, 7)}.${item.reportingDate.slice(0, 4)}`
          : '-',
        Stunden: Number(item.stunden.toFixed(2)),
        HSW_EUR: Number(item.gesamtHsw.toFixed(2)),
        Mueller_EUR: Number(item.gesamtMueller.toFixed(2)),
        Subkosten_EUR: Number((item.subKosten || 0).toFixed(2)),
        Gesamt_Brutto_EUR: Number(((item.gesamtBrutto ?? (item.gesamtHsw + item.gesamtMueller)) || 0).toFixed(2)),
        Gesamt_Netto_EUR: Number(item.gesamt.toFixed(2)),
        Differenz_Minimum_EUR: differences.differenceToMinimum,
        Differenz_Maximum_EUR: differences.differenceToMaximum,
        Stundenlohn_EUR_h: Number(item.hourlyRate.toFixed(2)),
        Masten_Montage: item.montageCount || 0,
        Masten_Demontage: item.demontageCount || 0
      };
    });

    const dataSheet = XLSX.utils.json_to_sheet(exportRows);
    dataSheet['!cols'] = [
      { wch: 34 }, { wch: 16 }, { wch: 14 }, { wch: 26 },
      { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 14 },
      { wch: 16 }, { wch: 16 }, { wch: 20 }, { wch: 20 },
      { wch: 14 }, { wch: 16 }, { wch: 18 }
    ];
    XLSX.utils.book_append_sheet(workbook, dataSheet, 'Baustellen');

    const summaryRows = [
      { Kennzahl: 'Filter Typ', Wert: settingsTypeFilter },
      { Kennzahl: 'Von Proforma-/Erstellungsdatum', Wert: settingsDateFrom || '-' },
      { Kennzahl: 'Bis Proforma-/Erstellungsdatum', Wert: settingsDateTo || '-' },
      { Kennzahl: 'Jahresübersicht: Datumsfilter', Wert: 'Nicht angewendet' },
      { Kennzahl: 'Anzahl Datensaetze', Wert: analyticsRows.length },
      { Kennzahl: 'Baustellen in Monatsdifferenzen', Wert: monthlyDifferenceRows.length },
      { Kennzahl: 'Baustellen in Jahresdifferenzen', Wert: yearlyDifferenceRows.length },
      { Kennzahl: 'Gewichteter Stundenlohn', Wert: Number(overviewAverageRate.toFixed(2)) },
      { Kennzahl: `Anzahl >= ${NORMAL_HOURLY_RATE.toFixed(1)} EUR/h (Gut+)`, Wert: overviewProfitabelCount },
      { Kennzahl: `Anzahl >= ${VERY_GOOD_HOURLY_RATE.toFixed(1)} EUR/h (Sehr gut)`, Wert: overviewVeryGoodCount },
      { Kennzahl: 'Montierte Masten (gesamt)', Wert: totalMontageCount },
      { Kennzahl: 'Demontierte Masten (gesamt)', Wert: totalDemontageCount }
    ];
    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    summarySheet['!cols'] = [{ wch: 34 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(workbook, summarySheet, 'Uebersicht');

    const differenceSheetHeaders = [
      'Zeitraum',
      'Baustellen',
      'Stunden',
      'Netto_Ist_EUR',
      'Minimum_Ziel_EUR',
      'Differenz_Minimum_EUR',
      'Maximum_Ziel_EUR',
      'Differenz_Maximum_EUR'
    ];
    const createDifferenceSheet = (items, periodType) => {
      const rows = items.map((item) => {
        const period = periodType === 'month'
          ? `${item.key.slice(5, 7)}.${item.key.slice(0, 4)}`
          : item.key;
        return [
          period,
          item.count,
          Number(item.totalHours.toFixed(2)),
          item.totalNet,
          item.minimumTarget,
          item.differenceToMinimum,
          item.maximumTarget,
          item.differenceToMaximum
        ];
      });
      const sheet = XLSX.utils.aoa_to_sheet([differenceSheetHeaders, ...rows]);
      sheet['!cols'] = [
        { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 16 },
        { wch: 18 }, { wch: 22 }, { wch: 18 }, { wch: 22 }
      ];
      return sheet;
    };
    XLSX.utils.book_append_sheet(workbook, createDifferenceSheet(monthlyDifferenceData, 'month'), 'Monatsdifferenzen');
    XLSX.utils.book_append_sheet(workbook, createDifferenceSheet(yearlyDifferenceData, 'year'), 'Jahresdifferenzen');

    const dateTag = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `Nachkalkulation_${dateTag}.xlsx`);
  };

  const timelineData = Object.values(
    analyticsRows.reduce((acc, row) => {
      if (!row.reportingDate) return acc;
      const monthKey = row.reportingDate.slice(0, 7);
      if (!acc[monthKey]) acc[monthKey] = { key: monthKey, totalNet: 0, totalHours: 0, count: 0 };
      acc[monthKey].totalNet += Number(row.gesamt) || 0;
      acc[monthKey].totalHours += Number(row.stunden) || 0;
      acc[monthKey].count += 1;
      return acc;
    }, {})
  )
    .map((item) => ({
      ...item,
      avgRate: item.totalHours > 0 ? item.totalNet / item.totalHours : 0
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const cityOrder = ["Meschede", "Olsberg", "Bestwig", "Sonstige"];
  const cityData = cityOrder.map((city) => {
    const rows = analyticsRows.filter((row) => row.city === city);
    const avgRate = getWeightedHourlyRate(rows);
    return { city, avgRate, count: rows.length };
  });

  const typeData = Object.values(
    analyticsRowsByTypeChart.reduce((acc, row) => {
      if (!acc[row.type]) acc[row.type] = { type: row.type, totalNet: 0, totalHours: 0, count: 0 };
      acc[row.type].totalNet += Number(row.gesamt) || 0;
      acc[row.type].totalHours += Number(row.stunden) || 0;
      acc[row.type].count += 1;
      return acc;
    }, {})
  )
    .map((item) => ({
      ...item,
      avgRate: item.totalHours > 0 ? item.totalNet / item.totalHours : 0
    }))
    .sort((a, b) => b.avgRate - a.avgRate);

  const distributionData = [
    {
      label: `< ${MIN_HOURLY_RATE.toFixed(0)} EUR/h`,
      count: analyticsRows.filter((row) => row.hourlyRate < MIN_HOURLY_RATE).length,
      color: '#ef4444'
    },
    {
      label: `${MIN_HOURLY_RATE.toFixed(0)} - ${NORMAL_HOURLY_RATE.toFixed(1)} EUR/h`,
      count: analyticsRows.filter((row) => row.hourlyRate >= MIN_HOURLY_RATE && row.hourlyRate < NORMAL_HOURLY_RATE).length,
      color: '#fb7185'
    },
    {
      label: `${NORMAL_HOURLY_RATE.toFixed(1)} - ${VERY_GOOD_HOURLY_RATE.toFixed(1)} EUR/h`,
      count: analyticsRows.filter((row) => row.hourlyRate >= NORMAL_HOURLY_RATE && row.hourlyRate < VERY_GOOD_HOURLY_RATE).length,
      color: '#22c55e'
    },
    {
      label: `>= ${VERY_GOOD_HOURLY_RATE.toFixed(1)} EUR/h`,
      count: analyticsRows.filter((row) => row.hourlyRate >= VERY_GOOD_HOURLY_RATE).length,
      color: '#16a34a'
    }
  ];

  const monthlyVolumeData = Object.values(
    analyticsRowsByTypeChart.reduce((acc, row) => {
      if (!row.reportingDate) return acc;
      const monthKey = row.reportingDate.slice(0, 7);
      if (!acc[monthKey]) acc[monthKey] = { key: monthKey, totalHours: 0, count: 0 };
      acc[monthKey].totalHours += row.stunden;
      acc[monthKey].count += 1;
      return acc;
    }, {})
  ).sort((a, b) => a.key.localeCompare(b.key));
  const monthlyDifferenceData = aggregateMonthlyNetDifferences(
    monthlyDifferenceRows,
    MIN_HOURLY_RATE,
    VERY_GOOD_HOURLY_RATE
  );
  const yearlyDifferenceData = aggregateYearlyNetDifferences(
    yearlyDifferenceRows,
    MIN_HOURLY_RATE,
    VERY_GOOD_HOURLY_RATE
  );
  const getDifferenceScale = (items) => Math.max(
    1,
    ...items.flatMap((item) => [
      Math.abs(item.differenceToMaximum),
      Math.abs(item.differenceToMinimum)
    ])
  );
  const monthlyDifferenceScale = getDifferenceScale(monthlyDifferenceData);
  const yearlyDifferenceScale = getDifferenceScale(yearlyDifferenceData);

  const timelineMax = Math.max(1, ...timelineData.map((item) => item.avgRate));
  const cityMax = Math.max(1, ...cityData.map((item) => item.avgRate));
  const typeMax = Math.max(1, ...typeData.map((item) => item.avgRate));
  const distributionMax = Math.max(1, ...distributionData.map((item) => item.count));
  const monthlyHoursMax = Math.max(1, ...monthlyVolumeData.map((item) => item.totalHours));

  const settingsCompanyLatNum = parseCoordinateInput(settingsCompanyLat);
  const settingsCompanyLngNum = parseCoordinateInput(settingsCompanyLng);
  const hasCompanyCoordinates = Number.isFinite(settingsCompanyLatNum) && Number.isFinite(settingsCompanyLngNum);

  const analyticsGeoRows = analyticsRows
    .filter((row) => Number.isFinite(row.lat) && Number.isFinite(row.lng))
    .map((row) => {
      const distanceKm = hasCompanyCoordinates
        ? calculateDistanceKm(row.lat, row.lng, settingsCompanyLatNum, settingsCompanyLngNum)
        : null;
      return {
        ...row,
        distanceKm: Number.isFinite(distanceKm) ? distanceKm : null
      };
    });

  const heatmapGeoPoints = analyticsGeoRows.map((row) => {
    const normalizedRate = Math.max(
      0,
      Math.min(1, (row.hourlyRate - MIN_HOURLY_RATE) / Math.max(0.0001, (VERY_GOOD_HOURLY_RATE + 10 - MIN_HOURLY_RATE)))
    );
    // Reduce low-value dominance and keep high hourly rates visibly green when zooming out.
    const intensity = 0.05 + (Math.pow(normalizedRate, 1.25) * 0.95);

    return {
      id: row.id,
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      hourlyRate: row.hourlyRate,
      status: row.status,
      type: row.type,
      city: row.city,
      distanceKm: row.distanceKm,
      intensity,
      baseRow: row
    };
  });

  const geoRasterCells = (() => {
    if (heatmapGeoPoints.length === 0) return [];

    const refLat = hasCompanyCoordinates ? settingsCompanyLatNum : heatmapGeoPoints[0].lat;
    const latDenominator = 111.32;
    const lngDenominator = Math.max(1, 111.32 * Math.cos(toRadians(refLat || 0)));
    const latStep = Math.max(0.0005, settingsGeoCellSizeKm / latDenominator);
    const lngStep = Math.max(0.0005, settingsGeoCellSizeKm / lngDenominator);

    const minLat = Math.min(...heatmapGeoPoints.map((point) => point.lat));
    const minLng = Math.min(...heatmapGeoPoints.map((point) => point.lng));
    const originLat = Math.floor(minLat / latStep) * latStep;
    const originLng = Math.floor(minLng / lngStep) * lngStep;

    const buckets = new Map();

    heatmapGeoPoints.forEach((point) => {
      const row = Math.floor((point.lat - originLat) / latStep);
      const col = Math.floor((point.lng - originLng) / lngStep);
      const key = `${row}|${col}`;
      if (!buckets.has(key)) {
        buckets.set(key, {
          key,
          row,
          col,
          count: 0,
          totalNet: 0,
          totalHours: 0,
          minRate: Infinity,
          maxRate: -Infinity,
          rows: []
        });
      }

      const bucket = buckets.get(key);
      bucket.count += 1;
      bucket.totalNet += Number(point.baseRow?.gesamt) || 0;
      bucket.totalHours += Number(point.baseRow?.stunden) || 0;
      bucket.minRate = Math.min(bucket.minRate, point.hourlyRate);
      bucket.maxRate = Math.max(bucket.maxRate, point.hourlyRate);
      bucket.rows.push(point.baseRow);
    });

    return Array.from(buckets.values()).map((bucket) => {
      const south = originLat + bucket.row * latStep;
      const north = south + latStep;
      const west = originLng + bucket.col * lngStep;
      const east = west + lngStep;
      const avgRate = bucket.totalHours > 0 ? bucket.totalNet / bucket.totalHours : 0;

      return {
        ...bucket,
        avgRate,
        bounds: [[south, west], [north, east]]
      };
    });
  })();

  const geoRasterCellMaxCount = Math.max(1, ...geoRasterCells.map((cell) => cell.count));

  const geoRowsWithDistance = analyticsGeoRows.filter((row) => Number.isFinite(row.distanceKm));

  const distanceCorrelation = (() => {
    if (geoRowsWithDistance.length < 3) return null;

    const distances = geoRowsWithDistance.map((row) => row.distanceKm);
    const rates = geoRowsWithDistance.map((row) => row.hourlyRate);
    const meanX = distances.reduce((sum, value) => sum + value, 0) / distances.length;
    const meanY = rates.reduce((sum, value) => sum + value, 0) / rates.length;

    let numerator = 0;
    let denomX = 0;
    let denomY = 0;

    for (let i = 0; i < distances.length; i += 1) {
      const dx = distances[i] - meanX;
      const dy = rates[i] - meanY;
      numerator += dx * dy;
      denomX += dx * dx;
      denomY += dy * dy;
    }

    const denominator = Math.sqrt(denomX * denomY);
    if (denominator <= 0) return null;
    return numerator / denominator;
  })();

  const distanceCorrelationInterpretation = (() => {
    if (distanceCorrelation === null) {
      return {
        label: 'Nicht auswertbar',
        detail: 'Zu wenig Datenpunkte für eine robuste Aussage (mind. 3 nötig).',
        toneColor: '#94a3b8'
      };
    }

    const absR = Math.abs(distanceCorrelation);
    const direction = distanceCorrelation > 0 ? 'positiv' : distanceCorrelation < 0 ? 'negativ' : 'neutral';

    let strength = 'sehr schwach';
    if (absR >= 0.7) strength = 'stark';
    else if (absR >= 0.5) strength = 'moderat';
    else if (absR >= 0.3) strength = 'schwach bis moderat';
    else if (absR >= 0.1) strength = 'schwach';

    let detail = 'Mit zunehmender Entfernung bleibt der Stundenlohn tendenziell ähnlich.';
    let toneColor = '#cbd5e1';

    if (direction === 'positiv') {
      detail = 'Mit zunehmender Entfernung steigt der Stundenlohn tendenziell.';
      toneColor = '#f87171';
    } else if (direction === 'negativ') {
      detail = 'Mit zunehmender Entfernung sinkt der Stundenlohn tendenziell.';
      toneColor = '#22c55e';
    }

    return {
      label: `${strength} ${direction}`,
      detail,
      toneColor
    };
  })();

  const distanceBands = [
    { key: '0-5', label: '0 bis 5 km', min: 0, max: 5 },
    { key: '5-15', label: '5 bis 15 km', min: 5, max: 15 },
    { key: '15-30', label: '15 bis 30 km', min: 15, max: 30 },
    { key: '30+', label: '30+ km', min: 30, max: Infinity }
  ].map((band) => {
    const rows = geoRowsWithDistance.filter((row) => row.distanceKm >= band.min && row.distanceKm < band.max);
    const avgRate = getWeightedHourlyRate(rows);
    return {
      ...band,
      count: rows.length,
      avgRate
    };
  });

  const geoMapCenter = hasCompanyCoordinates
    ? [settingsCompanyLatNum, settingsCompanyLngNum]
    : [51.15, 8.2];

  const geoMapBoundsKey = `${settingsTypeFilter}|${settingsDateFromISO}|${settingsDateToISO}|${settingsCompanyLat}|${settingsCompanyLng}|${heatmapGeoPoints.length}`;

  const openChartDetail = (title, rows, dateRange = {}) => {
    setChartDetailTitle(title);
    setChartDetailRows(Array.isArray(rows)
      ? rows.map((row) => ({
        ...row,
        differenceToMaximum: calculateNetDifferences(
          row.gesamt,
          row.stunden,
          MIN_HOURLY_RATE,
          VERY_GOOD_HOURLY_RATE
        ).differenceToMaximum
      }))
      : []);
    setChartDetailSearch("");
    setChartDetailStatusFilter("Alle");
    setChartDetailTypeFilter("Alle");
    setChartDetailDateFrom(dateRange.dateFrom || getCurrentYearStartDateString());
    setChartDetailDateTo(dateRange.dateTo || getTodayDateString());
    setChartDetailSortKey("reportingDate");
    setChartDetailSortDir("desc");
    setChartDetailOpen(true);
  };

  const getChartDetailDateRange = (periodKey, periodType) => {
    const range = getReportingPeriodDateRange(periodKey, periodType);
    if (!range) return undefined;
    return {
      dateFrom: normalizeDateValue(range.from),
      dateTo: normalizeDateValue(range.to)
    };
  };

  const openDifferencePeriodDetails = (periodKey, periodType) => {
    const sourceRows = periodType === 'month' ? monthlyDifferenceRows : yearlyDifferenceRows;
    const detailRows = sourceRows.filter((row) => row.reportingDate?.startsWith(periodKey));
    const periodLabel = periodType === 'month'
      ? `${periodKey.slice(5, 7)}.${periodKey.slice(0, 4)}`
      : periodKey;
    openChartDetail(
      `${periodType === 'month' ? 'Monat' : 'Jahr'} ${periodLabel} (${detailRows.length})`,
      detailRows,
      getChartDetailDateRange(periodKey, periodType)
    );
  };

  const renderDifferencePeriodCharts = (items, periodType, differenceScale) => {
    const isMonthly = periodType === 'month';

    return (
      <>
        <h4 className="jsx-style-e919a4a93f">
          {isMonthly ? 'Monatliche Differenzen' : 'Jahresübersicht'}: Minimum und Maximum
        </h4>
        <div className="nachkalk-monthly-diff-legend">
          {isMonthly
            ? 'Netto-Istsumme minus Zielwert.'
            : 'Von-/Bis-Datumsfilter wird ignoriert; der Typ-Filter bleibt aktiv.'}
          {' '}Grün = Plus, Rot = Minus. Auf Zeitraum klicken für Baustellen.
        </div>
        {items.length > 0 ? (
          <div className="nachkalk-monthly-diff-list">
            {items.map((item) => {
              const periodLabel = isMonthly
                ? `${item.key.slice(5, 7)}.${item.key.slice(0, 4)}`
                : item.key;

              return (
                <div className="nachkalk-monthly-diff-month" key={item.key}>
                  <button
                    type="button"
                    className="nachkalk-monthly-diff-period"
                    onClick={() => openDifferencePeriodDetails(item.key, periodType)}
                    title="Baustellen in diesem Zeitraum anzeigen"
                  >
                    <strong>{periodLabel}</strong>
                    <span>{item.count} {item.count === 1 ? 'Baustelle' : 'Baustellen'}</span>
                  </button>
                  <div className="nachkalk-monthly-diff-charts">
                    {[
                      {
                        key: 'maximum',
                        label: 'Maximum',
                        hourlyRate: VERY_GOOD_HOURLY_RATE,
                        target: item.maximumTarget,
                        difference: item.differenceToMaximum
                      },
                      {
                        key: 'minimum',
                        label: 'Minimum',
                        hourlyRate: MIN_HOURLY_RATE,
                        target: item.minimumTarget,
                        difference: item.differenceToMinimum
                      }
                    ].map((chart) => {
                      const barWidth = Math.min(50, (Math.abs(chart.difference) / differenceScale) * 50);
                      const differenceTone = chart.difference > 0 ? 'positive' : chart.difference < 0 ? 'negative' : 'neutral';

                      return (
                        <div className="nachkalk-monthly-diff-chart" key={chart.key}>
                          <div className="nachkalk-monthly-diff-chart-summary">
                            <strong>{chart.label} ({chart.hourlyRate.toFixed(2)} EUR/h)</strong>
                            <span>Netto: {formatEuro(item.totalNet)} · Ziel: {formatEuro(chart.target)}</span>
                            <strong className={`nachkalk-monthly-diff-value ${differenceTone}`}>
                              {chart.difference > 0 ? '+' : ''}{formatEuro(chart.difference)}
                            </strong>
                          </div>
                          <div className="nachkalk-monthly-diff-track">
                            <span
                              className={`nachkalk-monthly-diff-bar ${differenceTone}`}
                              style={{
                                left: chart.difference < 0 ? `${50 - barWidth}%` : '50%',
                                width: `${barWidth}%`
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="jsx-style-26123368f0">
            Keine Nachkalkulationsdaten im aktuellen Filter.
          </div>
        )}
      </>
    );
  };

  const toggleChartDetailSort = (key) => {
    if (chartDetailSortKey === key) {
      setChartDetailSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setChartDetailSortKey(key);
    setChartDetailSortDir(
      key === "hourlyRate" ||
      key === "stunden" ||
      key === "differenceToMaximum" ||
      key === "reportingDate"
        ? "desc"
        : "asc"
    );
  };

  const chartDetailDateFromISO = normalizeDateFilterInputToISO(chartDetailDateFrom);
  const chartDetailDateToISO = normalizeDateFilterInputToISO(chartDetailDateTo);
  const chartDetailSearchNeedle = chartDetailSearch.trim().toLowerCase();

  const chartDetailStatusOptions = ["Alle", ...Array.from(new Set(chartDetailRows.map((row) => row.status).filter(Boolean)))];
  const chartDetailTypeOptions = ["Alle", ...Array.from(new Set(chartDetailRows.map((row) => row.type).filter(Boolean)))];

  const chartDetailFilteredRows = chartDetailRows
    .filter((row) => chartDetailStatusFilter === "Alle" || row.status === chartDetailStatusFilter)
    .filter((row) => chartDetailTypeFilter === "Alle" || row.type === chartDetailTypeFilter)
    .filter((row) => !chartDetailDateFromISO || (row.reportingDate && row.reportingDate >= chartDetailDateFromISO))
    .filter((row) => !chartDetailDateToISO || (row.reportingDate && row.reportingDate <= chartDetailDateToISO))
    .filter((row) => {
      if (!chartDetailSearchNeedle) return true;
      const haystack = [
        row.name,
        row.status,
        row.type,
        row.city,
        row.abHsw,
        row.abMueller,
        row.reportingDate
      ].map((value) => String(value || "").toLowerCase()).join(" ");
      return haystack.includes(chartDetailSearchNeedle);
    })
    .sort((a, b) => {
      const direction = chartDetailSortDir === "asc" ? 1 : -1;

      if (chartDetailSortKey === "reportingDate") {
        return (a.reportingDate || "").localeCompare(b.reportingDate || "") * direction;
      }

      if (
        chartDetailSortKey === "hourlyRate" ||
        chartDetailSortKey === "stunden" ||
        chartDetailSortKey === "differenceToMaximum"
      ) {
        const aNum = Number(a[chartDetailSortKey] || 0);
        const bNum = Number(b[chartDetailSortKey] || 0);
        return (aNum - bNum) * direction;
      }

      const aText = String(a[chartDetailSortKey] || "").toLowerCase();
      const bText = String(b[chartDetailSortKey] || "").toLowerCase();
      return aText.localeCompare(bText, 'de') * direction;
    });

  const openProjectFromChartRow = (row) => {
    if (!row?.id) return;
    const project = projects.find((item) => item.id === row.id);
    if (!project) return;
    setChartDetailOpen(false);
    setSettingsOpen(false);
    openProject(project);
  };

  // Prüfe: Ist der Tab korrekt UND sind wir in der Detailansicht (Projekt offen)?
  const isWideLayout = mode === "detail" && (activeTab === "Aufmaß" || activeTab === "Abrechnung" || activeTab === "Dateien") && !!selectedProject;
  const aufmassMastLinks = activeTab === "Aufmaß"
    ? matchAufmassMasten(form.aufmass?.masten || [], form.masten || [])
    : [];
  const kabelSummen = calculateKabelSummen(form.aufmass?.masten);
  const muffenErw = calculateMuffenMontierenErw(form.aufmass?.masten);
  const dialogRelatedProject = appDialog?.relatedProjectId
    ? projects.find((project) => project.id === appDialog.relatedProjectId)
      || (selectedProject?.id === appDialog.relatedProjectId ? selectedProject : null)
    : null;
  const openDialogRelatedProject = () => {
    if (!dialogRelatedProject) return;
    closeAppDialog(false);
    setBauzeitenplanOpen(false);
    openProject(dialogRelatedProject);
  };
  const openToastRelatedProject = (toastMessage, project) => {
    if (!project) return;
    dismissToast(toastMessage.id);
    setBauzeitenplanOpen(false);
    openProject(project);
  };

  const notifToday = startOfDay(new Date());
  const notifPlanStatuses = new Set(["offen", "geplant", "in bearbeitung"]);
  const notifications = [];
  projects.forEach((p) => {
    const statuses = getProjectStatuses(p).map((status) => status.trim().toLowerCase());
    if (statuses.some((status) => notifPlanStatuses.has(status))) {
      const entries = scheduleEntries.filter((e) => e.project === p.id);
      if (entries.length > 0) {
        const row = bzpProjectRows.find((r) => r.id === p.id);
        const allDone = row && row.remainingWorkDays === 0
          && entries.every((e) => startOfDay(new Date(e.end_date)) < notifToday);
        if (allDone) {
          notifications.push({
            key: `done:${p.id}`, type: "done", project: p, newStatus: "Fertig für Abrechnung",
            text: "Alle geplanten Tage sind abgeschlossen. Status auf „Fertig für Abrechnung“ setzen?"
          });
        } else if (!statuses.includes("in bearbeitung") && entries.some((e) => startOfDay(new Date(e.start_date)) <= notifToday)) {
          notifications.push({
            key: `start:${p.id}`, type: "start", project: p, newStatus: "In Bearbeitung",
            text: "Der geplante Termin ist erreicht. Status auf „In Bearbeitung“ setzen?"
          });
        }
      }
    }
    if (statuses.includes("fertig für abrechnung") && (p?.status_changed_at || p?.updated)) {
      const updatedAt = new Date(p.status_changed_at || p.updated);
      if (!Number.isNaN(updatedAt.getTime()) && (Date.now() - updatedAt.getTime()) >= 14 * 86400000) {
        notifications.push({
          key: `billing:${p.id}:${updatedAt.getTime()}`, type: "billing", project: p,
          text: "Seit mindestens 2 Wochen „Fertig für Abrechnung“ – muss noch abgerechnet werden."
        });
      }
    }
    if (Number(proformaReminderDays) > 0 && statuses.some(isProformaStatus)) {
      const sentAt = getProformaSentTimestampFromAufmass(p);
      if (sentAt && (Date.now() - sentAt.getTime()) >= Number(proformaReminderDays) * 86400000) {
        notifications.push({
          key: `proforma:${p.id}:${sentAt.getTime()}`, type: "proforma", project: p,
          text: `Proforma-Rechnung seit mindestens ${proformaReminderDays} Tagen offen.`
        });
      }
    }
  });
  const notificationDismissalsReady = !!user?.id && notificationDismissalsLoadedFor === user.id;
  const visibleNotifications = notificationDismissalsReady && reminderSettingsLoadedFor === user?.id ? notifications.filter((n) => {
    if (!isReminderEnabled(n.type, { proformaReminderEnabled, statusReminderEnabled })) return false;
    // Nur Hinweise anzeigen, die die Rolle auch sehen bzw. umsetzen darf.
    if (n.type === "done" || n.type === "start") {
      if (!can("bauzeitenplan") || !canEditTab("Allgemein")) return false;
    } else if (!canViewTab("Abrechnung")) {
      return false;
    }
    const dismissedAt = dismissedNotificationKeys[n.key];
    return !dismissedAt || (Date.now() - dismissedAt) >= 7 * 86400000;
  }) : [];
  const unreadNotificationCount = visibleNotifications.length;
  const closeNotifications = () => setNotificationsOpen(false);
  const saveNotificationDismissal = async (notification) => {
    const userId = user?.id;
    const dismissedAt = Date.now();
    if (!userId) {
      setDismissedNotificationKeys((previous) => ({ ...previous, [notification.key]: dismissedAt }));
      return true;
    }

    const collection = pb.collection("notification_dismissals");
    const body = {
      user: userId,
      notification_key: notification.key,
      dismissed_at: dismissedAt
    };

    try {
      let record;
      const recordId = notificationDismissalRecordIdsRef.current.get(notification.key);
      if (recordId) {
        record = await collection.update(recordId, body);
      } else {
        try {
          record = await collection.create(body);
        } catch (error) {
          if (error?.status !== 400 && error?.status !== 409) throw error;
          const existing = await collection.getFirstListItem(
            `user = "${userId}" && notification_key = "${notification.key}"`,
            { requestKey: null }
          );
          record = await collection.update(existing.id, body);
        }
      }

      notificationDismissalRecordIdsRef.current.set(notification.key, record.id);
      setDismissedNotificationKeys((previous) => ({ ...previous, [notification.key]: dismissedAt }));
      return true;
    } catch (error) {
      console.error("Benachrichtigung konnte nicht synchronisiert werden:", error);
      setToast("Benachrichtigung konnte nicht synchronisiert werden");
      return false;
    }
  };
  const confirmNotificationStatus = async (n) => {
    try {
      const replacedStatuses = getStatusesReplacedBy(n.newStatus);
      const statuses = [...new Set([...getProjectStatuses(n.project), n.newStatus])]
        .filter((status) => !replacedStatuses.includes(status))
        .sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
      const updated = await pb.collection('projects').update(n.project.id, { status: statuses[0], statuses });
      setProjects((prev) => prev.map((p) => (p.id === n.project.id ? { ...p, ...updated } : p)));
      const dismissalSaved = await saveNotificationDismissal(n);
      setToast(dismissalSaved
        ? `Status von "${n.project.name || "Baustelle"}" auf ${n.newStatus} gesetzt`
        : "Status geändert, Benachrichtigung konnte nicht synchronisiert werden");
    } catch (error) {
      console.error(error);
      setToast("Fehler beim Ändern des Status");
    }
    scheduleToastDismiss(2500);
  };
  const openNotificationProject = (n) => {
    closeNotifications();
    setBauzeitenplanOpen(false);
    openProject(n.project);
  };

  return (
  <div className="app-layout">
    {tooltipsEnabled && <GlobalTooltip />}

    {/* Das Banner ist JETZT IMMER SICHTBAR (außer bei 'hidden') */}
    {updateStatus !== 'hidden' && (
  <div className="update-banner-container">
    {/* Die CSS-Klasse ändert sich dynamisch, z. B. zu "update-banner downloading" */}
    <div className={`update-banner ${updateStatus}`}>

      <div className="update-content">
        <span>
          {updateStatus === 'checking' && `🔍 App-Version: v${version} (Prüfe auf Updates...)`}
          {updateStatus === 'up-to-date' && `✨ App-Version: v${version} (Aktuell)`}
          {updateStatus === 'downloading' && `⏳ Neues Update wird im Hintergrund geladen... (${Math.round(downloadPercent)}%)`}
          {updateStatus === 'ready' && `🎉 Update erfolgreich geladen! Bereit zum Installieren.`}
        </span>

        {updateStatus === 'ready' && (
          <button
            className="update-btn"
            onClick={() => {
              if (window.desktopAPI && window.desktopAPI.send) {
                window.desktopAPI.send('install-update');
              }
            }}
          >
            Jetzt installieren & App neu starten
          </button>
        )}
      </div>

      {/* Das Schließen-Kreuz */}
      <button
        className="update-close"
        onClick={() => setUpdateStatus('hidden')}
      >
        ✕
      </button>

    </div>
  </div>
)}

      {!user ? (
      /* --- LOGIN BEREICH --- */
      <div className="login-overlay jsx-style-2a9f120870" >
  <form onSubmit={(e) => {
    e.preventDefault();
    setLoginNotice(null);
    if (registerMode) {
      handleRegister(e);
      return;
    }
    if (passwordResetMode) {
      handlePasswordResetRequest(e);
      return;
    }
    // Speichern der E-Mail, wenn Checkbox aktiv ist
    if (rememberMe) {
      localStorage.setItem("baustellen_remembered_email", loginEmail);
    } else {
      localStorage.removeItem("baustellen_remembered_email");
    }
    handleLogin(e); // Deine eigentliche Login-Funktion aufrufen
  }} className="jsx-style-abbc77aaba" >
    <h2 className="jsx-style-ce50fd2f7f" >
      {registerMode ? "Registrieren" : passwordResetMode ? "Passwort zurücksetzen" : "Baustellen Login"}
    </h2>

    {loginNotice && (
      <div role="alert" className="jsx-style-1130764473" style={{ background: loginNotice.type === "success" ? '#dcfce7' : loginNotice.type === "warning" ? '#fef3c7' : '#fee2e2', color: loginNotice.type === "success" ? '#166534' : loginNotice.type === "warning" ? '#92400e' : '#991b1b' }}>
        {loginNotice.text}
      </div>
    )}

    <input
      type="email" placeholder="E-Mail" value={loginEmail}
      onChange={(e) => setLoginEmail(e.target.value)}
      className="jsx-style-20387a1183"
      required
    />

    {!passwordResetMode && (
      <input
        type="password" placeholder="Passwort" value={loginPass}
        onChange={(e) => setLoginPass(e.target.value)}
        className="jsx-style-20387a1183"
        required
      />
    )}

    {registerMode && (
      <input
        type="password" placeholder="Passwort wiederholen" value={loginPass2}
        onChange={(e) => setLoginPass2(e.target.value)}
        minLength={8}
        className="jsx-style-20387a1183"
        required
      />
    )}

    {/* --- NEU: "Merken" Checkbox --- */}
    {!registerMode && !passwordResetMode && (
    <label className="jsx-style-811aceda51" >
      <input
        type="checkbox"
        checked={rememberMe}
        onChange={(e) => setRememberMe(e.target.checked)}
        className="jsx-style-9a49832d50"
      />
      E-Mail Adresse merken
    </label>
    )}

    <button type="submit" className="jsx-style-44fa3d6354" >
      {registerMode ? "Registrieren" : passwordResetMode ? "Reset-E-Mail anfordern" : "Anmelden"}
    </button>
    {!registerMode && !passwordResetMode && (
      <button type="button" onClick={() => { setPasswordResetMode(true); setLoginPass(""); setLoginNotice(null); }} className="jsx-style-2a062fbdd5" >
        Passwort vergessen?
      </button>
    )}
    <button type="button" onClick={() => {
      if (passwordResetMode) {
        setPasswordResetMode(false);
      } else {
        setRegisterMode(!registerMode);
      }
      setLoginPass("");
      setLoginPass2("");
      setLoginNotice(null);
    }} className="jsx-style-2a062fbdd5" >
      {registerMode || passwordResetMode ? "Zurück zum Login" : "Noch kein Konto? Registrieren"}
    </button>
  </form>
  <section className="login-tip-carousel" aria-label="Tipps zur Baustellen-App">
    <div className="login-tip-heading">
      <strong>Schon gewusst?</strong>
      <span aria-hidden="true">{loginTipIndex + 1} / {LOGIN_TIPS.length}</span>
    </div>
    <p className="login-tip-text" aria-live="off">{LOGIN_TIPS[loginTipIndex]}</p>
    <div className="login-tip-controls">
      <button
        type="button"
        aria-label="Vorheriger Tipp"
        data-tooltip="Zeigt den vorherigen Tipp."
        onClick={() => setLoginTipIndex((current) => (current - 1 + LOGIN_TIPS.length) % LOGIN_TIPS.length)}
      >
        ‹
      </button>
      <button
        type="button"
        aria-label="Nächster Tipp"
        data-tooltip="Zeigt den nächsten Tipp."
        onClick={() => setLoginTipIndex((current) => (current + 1) % LOGIN_TIPS.length)}
      >
        ›
      </button>
    </div>
  </section>
</div>
    ) : (
      /* --- DEINE EIGENTLICHE APP --- */
      <>
      <button
        className={["jsx-style-1cd0661405", (`sidebar-toggle ${sidebarOpen ? "shifted" : ""}`)].filter(Boolean).join(" ")}
        type="button"
        aria-label={sidebarOpen ? "Seitenleiste schließen" : "Seitenleiste öffnen"}
        data-tooltip={sidebarOpen ? "Blendet die Seitenleiste aus." : "Öffnet die Seitenleiste."}
        onClick={() => setSidebarOpen(!sidebarOpen)}
        style={{ left: sidebarOpen && isWideLayout ? "min(85vw, 1225px)" : undefined, zIndex: isWideLayout ? 51 : undefined }}
      >
        {sidebarOpen ? "◀" : "☰"}
      </button>

    {/* HIER WIRD DIE BREITE LIVE ERWEITERT, WENN DER TAB "Aufmaß" AKTIV IST */}
    <div
      className={["jsx-style-176d39d20b", (`sidebar ${sidebarOpen ? "open" : "closed"}`)].filter(Boolean).join(" ")}
      style={{ width: isWideLayout && sidebarOpen ? "85vw" : undefined, maxWidth: isWideLayout && sidebarOpen ? "1200px" : undefined, zIndex: isWideLayout ? 50 : undefined }}
    >
      <div className="sidebar-content jsx-style-37dbad8346" >

        {/* --- 1. STATISCHER HEADER (Bleibt immer oben) --- */}
        <div className={`sidebar-header-static${mode === "list" ? " project-list-mode" : ""}`}>
      {isOfflineReadOnly && (
        <div className="offline-banner" role="status">
          <strong>Offline – nur Lesen</strong>
          <span>
            {offlineSnapshotAt
              ? `Stand vom ${new Date(offlineSnapshotAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`
              : "Änderungen sind erst wieder mit Internetverbindung möglich."}
          </span>
        </div>
      )}
      <div className="header-bar">
        {can("createProject") && (
        <button onClick={() => {
            setShowAnfahrschadenPositionen(true);
            setMode("create");
            setForm(emptyForm);
            setFileUploadFolderId(effectiveDefaultFileFolderId);
            setSelectedPosition(null);
            setSelectedProject(null);
            setActiveTab("Allgemein");
            setSearchAddress("");
            setSearchResults([]);
          }}>
          + Neue Baustelle
        </button>
        )}
        <button onClick={handleBack}>← Zurück </button>
        {can("bauzeitenplan") && (
        <button onClick={() => setBauzeitenplanOpen(true)} className="jsx-style-e86bd4cf66" >
          Bauzeitenplan
        </button>
        )}
        {can("winterdienst") && (
        <button onClick={() => setWinterdienstOpen(true)} className="jsx-style-e86bd4cf66" >
          Winterdienst
        </button>
        )}
        <button onClick={() => {
          setSettingsModalTab("Einstellungen");
          setSettingsOpen(true);
        }} className="jsx-style-e91129e1af" >
          Einstellungen
        </button>
      </div>

      {/* SUCHE UND FILTER: Jetzt HIER im statischen Header */}
      {mode === "list" && (
        <div className="project-list-filters">
          {/* Suche */}
          <div className="project-search">
            <input
              type="text"
              placeholder="Suchen..."
              aria-label="Baustellen suchen"
              data-tooltip="Filtert die Baustellenliste nach dem eingegebenen Suchtext."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="project-search-input"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="project-search-clear"
                aria-label="Suche leeren"
                data-tooltip="Entfernt den Suchtext und setzt den Suchfilter zurück."
              >✕</button>
            )}
          </div>

          {/* Filter mit Mehrfachauswahl und Checkmarks */}
          <div className="filter-multi-row">
            <div className="filter-multi" ref={statusFilterRef}>
              <label className="filter-multi-label">Status</label>
              <button
                type="button"
                onClick={() => setStatusFilterOpen((prev) => !prev)}
                className="filter-multi-toggle"
              >
                <span className="filter-multi-toggle-text">{!selectedStatusFilters.includes("Alle") &&
                  selectedStatusFilters.length === UNBILLED_STATUS_VALUES.length &&
                  UNBILLED_STATUS_VALUES.every((v) => selectedStatusFilters.includes(v))
                    ? "Nicht abgerechnet"
                    : getMultiFilterSummary(selectedStatusFilters, STATUS_FILTER_OPTIONS)}</span>
                <span className="filter-multi-arrow">▾</span>
              </button>
              {statusFilterOpen && (
                <div className="filter-multi-menu">
                  <label
                    className="filter-multi-option"
                    onClick={(e) => {
                      e.preventDefault();
                      setSelectedStatusFilters(UNBILLED_STATUS_VALUES);
                    }}
                  >
                    <input
                      type="checkbox"
                      className="filter-multi-checkbox"
                      readOnly
                      checked={
                        !selectedStatusFilters.includes("Alle") &&
                        selectedStatusFilters.length === UNBILLED_STATUS_VALUES.length &&
                        UNBILLED_STATUS_VALUES.every((v) => selectedStatusFilters.includes(v))
                      }
                    />
                    <span className="filter-multi-option-text">Nicht abgerechnet</span>
                  </label>
                  {STATUS_FILTER_OPTIONS.map((option) => {
                    const checked = isMultiFilterChecked(option.value, selectedStatusFilters);
                    return (
                      <label
                        key={option.value}
                        className="filter-multi-option"
                        onDoubleClick={() => keepOnlyOneStatusFilter(option.value)}
                      >
                        <input
                          type="checkbox"
                          className="filter-multi-checkbox"
                          checked={checked}
                          onChange={() => toggleMultiFilterValue(option.value, selectedStatusFilters, setSelectedStatusFilters, STATUS_FILTER_OPTIONS)}
                        />
                        <span className="filter-multi-option-text">{option.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="filter-multi" ref={typeFilterRef}>
              <label className="filter-multi-label">Typ</label>
              <button
                type="button"
                onClick={() => setTypeFilterOpen((prev) => !prev)}
                className="filter-multi-toggle"
              >
                <span className="filter-multi-toggle-text">{getMultiFilterSummary(selectedTypeFilters, TYPE_FILTER_OPTIONS)}</span>
                <span className="filter-multi-arrow">▾</span>
              </button>
              {typeFilterOpen && (
                <div className="filter-multi-menu">
                  {TYPE_FILTER_OPTIONS.map((option) => {
                    const checked = isMultiFilterChecked(option.value, selectedTypeFilters);
                    return (
                      <label
                        key={option.value}
                        className="filter-multi-option"
                        onDoubleClick={() => keepOnlyOneTypeFilter(option.value)}
                      >
                        <input
                          type="checkbox"
                          className="filter-multi-checkbox"
                          checked={checked}
                          onChange={() => toggleMultiFilterValue(option.value, selectedTypeFilters, setSelectedTypeFilters, TYPE_FILTER_OPTIONS)}
                        />
                        <span className="filter-multi-option-text">{option.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <h3 className="project-list-heading">Baustellen</h3>
              {mode === "detail" && (
                <div className="project-status-list project-status-header">
                  {getProjectStatuses(form).map((status) => (
                    <span
                      key={status}
                      className="project-status-list-dot"
                      style={{ background: STATUS_COLORS[status] }}
                      title={status}
                      aria-label={status}
                    />
                  ))}
                </div>
              )}

              {mode === "detail" && (
                <div className="tabs jsx-style-d581945519" >
                  {visibleTabs.map((t) => (
                    <div
                      key={t}
                      className={["jsx-style-74d2ecbf90", (`tab ${activeTab === t ? "active" : ""}`)].filter(Boolean).join(" ")}
                      onClick={() => {
                        if (t === "Vorlage") copyTemplate();
                        else setActiveTab(t);
                      }}

                    >
                      {t}
                    </div>
                  ))}
                </div>
              )}
              {/* Hier einfügen wenn nicht scrollbar sein soll */}

    </div>

    <div
      ref={sidebarScrollAreaRef}
      className={`sidebar-scroll-area${mode === "list" ? " project-list-view" : ""}`}
    >
              {mode === "list" && (
                <>
      {filteredProjects.map((p) => (
        <div
          key={p.id}
          className="project-card"
          onClick={() => openProject(p)}
          // --- DRAG & DROP LOGIK START ---
          onDragOver={(e) => {
            e.preventDefault();
            e.currentTarget.style.border = "2px solid #3498db"; // Highlight beim Drüberziehen
            e.currentTarget.style.backgroundColor = "rgba(52, 152, 219, 0.1)";
          }}
          onDragLeave={(e) => {
            e.currentTarget.style.border = "none"; // Reset wenn man wegzieht
            e.currentTarget.style.backgroundColor = "transparent";
          }}
          onDrop={async (e) => {
        e.preventDefault();
        // Styles zurücksetzen
        e.currentTarget.style.border = "none";
        e.currentTarget.style.backgroundColor = "transparent";

        const rawFiles = Array.from(e.dataTransfer.files);
        if (rawFiles.length === 0) return;
        if (blockWhenOffline()) return;

        let uploadToastId = null;
        try {
          const compressedFiles = markFilesWithFolder(
            markFilesWithSecurityLevel(await compressFilesForUpload(rawFiles))
          );
          uploadToastId = pushToast("⏳ Upload läuft...", p.id, "info", null);

          const updatedRecord = await uploadProjectFiles(p, compressedFiles);

          // 3. State synchronisieren
          setProjects(prev => prev.map(proj => proj.id === updatedRecord.id ? updatedRecord : proj));

          if (selectedProject?.id === p.id) {
            setOriginalProject(updatedRecord);
            setForm(updatedRecord);
          }

          dismissToast(uploadToastId);
          setProjectToast(`✅ Alle Dateien zu "${p.name}" hinzugefügt!`, p.id);
          scheduleToastDismiss(2500);

        } catch (err) {
          console.error("Upload Fehler:", err);
          if (uploadToastId != null) dismissToast(uploadToastId);
          setToast(err.message === 'Zeitüberschreitung beim Hochladen der Dateien.'
            ? '❌ Upload abgebrochen: Zeitüberschreitung. Bitte erneut versuchen.'
            : err.userMessage ? `❌ ${err.userMessage}`
            : '❌ Upload fehlgeschlagen. Bitte Verbindung prüfen und erneut versuchen.');
          scheduleToastDismiss(6000);
        }
      }}
          // --- DRAG & DROP LOGIK ENDE ---
        >
          <div className="project-card-title">
            <strong className="project-card-name">{p.name}</strong>
          </div>
          <div className="project-status-list project-card-statuses">
            {getProjectStatuses(p).map((status) => (
              <span
                key={status}
                className="project-status-list-dot"
                style={{ background: STATUS_COLORS[status] }}
                title={status}
                aria-label={status}
              />
            ))}
          </div>
          <div className="project-card-meta">{p.type}</div>
          {p.ab_hsw && <div className="project-card-meta">AB HSW: {p.ab_hsw}</div>}
          {p.ab_mueller && <div className="project-card-meta">AB Müller: {p.ab_mueller}</div>}
          {p.westnetz && (
            <div className="project-card-meta">
              <strong>WN:</strong>
              {p.westnetz.split("\n").map((w, i) => (
                <div key={i} className="project-card-westnetz-line">• {w}</div>
              ))}
            </div>
          )}
          {p.notes?.trim() && (
            <div className="project-card-notes">
              <strong>Notizen:</strong>
              <div>{p.notes}</div>
            </div>
          )}
        </div>
      ))}
          </>
        )}

        {(mode === "detail" || mode === "create") && (
          <fieldset
            disabled={activeTabLocked}
            className="jsx-style-7af606e37d" style={{ opacity: activeTabLocked ? 0.85 : 1 }}
          >
            {activeTabLocked && (
              <div className="jsx-style-29d7179f2d" >
                Nur Ansicht – keine Berechtigung zum Bearbeiten.
              </div>
            )}

            {activeTab === "Allgemein" && (
              <>
                {mode === "create" && (
                  <>
                    <label>Adresse suchen</label>
                    <div className="jsx-style-244885b95b" >
                      <input value={searchAddress} onChange={(e) => {
                          const value = e.target.value;
                          setSearchAddress(value);
                          if (searchTimeout) clearTimeout(searchTimeout);
                          setSearchTimeout(setTimeout(() => searchLocation(value), 500));
                        }} placeholder="Straße + Ort" />
                      {searchResults.length > 0 && (
                        <div className="jsx-style-3f2c750448" >
                          {searchResults.map((r, i) => (
                            <div key={i} onClick={() => {
                                setSelectedPosition({ lat: Number(r.lat), lng: Number(r.lon) });
                                setForm(prev => ({ ...prev, address: r.display_name }));
                                setSearchAddress(r.display_name);
                                setSearchResults([]);
                              }} className="jsx-style-599001743b" >
                              {r.display_name}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
                <label>Name</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <label>Adresse</label>
                <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                <label>Westnetznummer</label>
                <textarea value={form.westnetz || ""} onChange={(e) => setForm({ ...form, westnetz: e.target.value })} rows={2} className="jsx-style-e50c8e2caf"  />
                <label>AB-Nummer HSW</label>
                <input value={form.ab_hsw || ""} onChange={(e) => setForm({ ...form, ab_hsw: e.target.value })} />
                <label>AB-Nummer Müller</label>
                <input value={form.ab_mueller || ""} onChange={(e) => setForm({ ...form, ab_mueller: e.target.value })} />
                <label>Typ</label>
                <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  <option>Konzept</option><option>Anfahrschaden</option><option>Störung</option><option>LK-Tausch</option><option>Sonstiges</option>
                </select>
                <label>Status</label>
                <details className="project-status-dropdown">
                  <summary className="project-status-dropdown-trigger">
                    <span className="project-status-list">
                      {getProjectStatuses(form).map((status) => (
                        <span key={status} className="project-status-badge" style={{ background: STATUS_COLORS[status] }}>
                          {status}
                        </span>
                      ))}
                    </span>
                    <span aria-hidden="true">▾</span>
                  </summary>
                  <div className="project-status-dropdown-menu">
                    {STATUS_ORDER.map((status) => {
                      const selected = getProjectStatuses(form).includes(status);
                      const onlySelectedStatus = selected && getProjectStatuses(form).length === 1;
                      return (
                        <button
                          key={status}
                          type="button"
                          className={`project-status-dropdown-option${selected ? " selected" : ""}`}
                          aria-pressed={selected}
                          disabled={onlySelectedStatus}
                          onClick={() => handleStatusChange(status)}
                        >
                          <span className="project-status-dropdown-color" style={{ background: STATUS_COLORS[status] }} />
                          <span>{status}</span>
                          {selected && <span className="project-status-dropdown-check" aria-hidden="true">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </details>
                <label>PGK</label>
                <input value={form.pgk} onChange={(e) => setForm({ ...form, pgk: e.target.value })} />
                {mode === "detail" && (
                  <>
                    <label>Terminierung (Bauzeitenplan)</label>
                    {(() => {
                      const projectSchedule = scheduleEntries
                        .filter((entry) => entry.project === selectedProject?.id)
                        .slice()
                        .sort((a, b) => new Date(a.start_date) - new Date(b.start_date));
                      if (projectSchedule.length === 0) {
                        return (
                          <div className="jsx-style-bc6955b34c" >
                            Noch nicht im Bauzeitenplan eingeplant.
                          </div>
                        );
                      }
                      return (
                        <div className="jsx-style-d5914edd84" >
                          {projectSchedule.map((entry) => (
                            <div key={entry.id} className="jsx-style-a437ff4d1d" >
                              <span className="jsx-style-8924604041" style={{ background: entry.color || "#0284c7" }} />
                              <strong>{entry.expand?.crew?.name || "Unbekannte Truppe"}</strong>
                              <span>{formatDateToDDMMYYYY(new Date(entry.start_date))} – {formatDateToDDMMYYYY(new Date(entry.end_date))}</span>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </>
                )}
                <label>Notizen</label>
                <textarea ref={notesRef} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={4} className="jsx-style-18c57dd905"  />
                {mode === "create" ? (
    <button
      onClick={createProject}
      className="jsx-style-5a6491b7f9"
    >
      ✔ Baustelle speichern
    </button>
  ) : can("deleteProject") && (
    <button
      className="delete-btn jsx-style-355f4ad668"
      onClick={() => deleteProject(selectedProject.id)}

    >
      Baustelle löschen
    </button>
  )}
                </>
              )}

{activeTab === "Masten" && (
  <div className="masten-container">
    {(() => {
      const totalMasten = form.masten.length;
      const countMontage = form.masten.filter((m) => String(m?.aktion || "") === "Montage").length;
      const countDemontage = form.masten.filter((m) => String(m?.aktion || "") === "Demontage").length;
      const countTausch = form.masten.filter((m) => String(m?.aktion || "") === "Tausch").length;
      const isCurrentProjectKonzept = isKonzeptProjectType(form.type);
      const estimatedFullDays = estimateFullDaysFromActionCounts({
        mastenMontage: countMontage,
        mastenTausch: countTausch,
        mastenDemontage: countDemontage
      });
      const adjustedEstimatedFullDays = isCurrentProjectKonzept ? Math.ceil(estimatedFullDays * dynamicTimeFactor) : 0;
      const estimatedDurationLabel = isCurrentProjectKonzept ? formatWorkDaysLabel(adjustedEstimatedFullDays) : "-";
      const baseEstimatedDurationLabel = formatWorkDaysLabel(estimatedFullDays);
      const actualWorkDaysValue = form.aufmass?.allgemein?.tatsaechlicheWerktage || "";
      const calibrationSampleCount = historicalTimeCalibration.sampleCount;
      return (
        <>
        {/* --- NEU: STATISTIK ÜBERSICHT --- */}
          <div className="stats-container">
            <div className="stat-card">
              <span className="stat-value">{totalMasten}</span>
              <span className="stat-label">Gesamt</span>
            </div>
            <div className="stat-card stat-tausch">
              <span className="stat-value jsx-style-b40384491d" >{countTausch}</span>
              <span className="stat-label">Tausch</span>
            </div>
            <div className="stat-card stat-montage">
              <span className="stat-value jsx-style-d99b7b35a9" >{countMontage}</span>
              <span className="stat-label">Montage</span>
            </div>
            <div className="stat-card stat-demontage">
              <span className="stat-value jsx-style-e216027010" >{countDemontage}</span>
              <span className="stat-label">Demontage</span>
            </div>
            {isCurrentProjectKonzept && (
              <div className="stat-card stat-time" title="Berechnet aus Montage 1,8/Tag, Tausch 1,2/Tag, Demontage 3,7/Tag und mit Ist-Werktagen vergangener Konzept-Baustellen dynamisch korrigiert">
                <span className="stat-value jsx-style-71556c24ba" >{estimatedDurationLabel}</span>
                <span className="stat-label">Zeitbedarf</span>
              </div>
            )}
          </div>

          {isCurrentProjectKonzept && (
            <div className="jsx-style-5930ee4998" >
              <div className="jsx-style-987bf308d7" >
                <label className="jsx-style-f490c467fe" >Tatsächlich gebraucht (Werktage)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  className="mast-input-base jsx-style-e9234fca55"

                  placeholder="z.B. 8"
                  value={actualWorkDaysValue}
                  onChange={(e) => updateAufmassAllgemein('tatsaechlicheWerktage', e.target.value)}
                />
                <div className="jsx-style-fba9fd3e71" >
                  {`Basis: ${baseEstimatedDurationLabel} | Korrekturfaktor: ${dynamicTimeFactor.toFixed(2)} (${calibrationSampleCount} Konzept-Baustellen mit Ist-Wert)`}
                </div>
              </div>
            </div>
          )}

          <MastBatchForm
            onAdd={(masten) => addBatchMasten(masten, false)}
          />

          {/* --- MASTEN LISTE --- */}
          <div className="jsx-style-89e7d1f47b" >
            {/* Wir sortieren hier das Array für die Anzeige */}
            {[...form.masten]
              .sort((a, b) => {
                const sortA = getMastSortKey(a.mastLabel);
                const sortB = getMastSortKey(b.mastLabel);

                if (sortA.number !== sortB.number) return sortA.number - sortB.number;
                return sortA.suffixIndex - sortB.suffixIndex;
              })
              .map((m, index) => {
                // WICHTIG: Wir suchen den echten Index im Original-Array,
                // damit updateMast den richtigen Datensatz ändert!
                const originalIndex = findOriginalIndexByMast(form.masten, m);

                const displayNum = (() => {
                  const parsed = parseMastLabel(m.mastLabel);
                  if (parsed.number) return `${parsed.number}${parsed.suffix || ""}`;
                  return String(m.mastLabel || "").replace(/^Mast\s*/i, "").trim();
                })();
                const currentTyp = m.leuchten && m.leuchten[0] ? m.leuchten[0].typ : "";
                const isCustomLeuchte = currentTyp && !LEUCHTEN_DATA[currentTyp] && currentTyp !== "";

                return (
                  <div key={m.id || `mast-${displayNum || index + 1}-${index}`} className={`mast-card ${getMastActionColorClass(m.aktion)}`}>
                    {/* HEADER */}
                    <div className="mast-header">
                      <div className="field-group">
                        <span className="field-label">MAST</span>
                        <div className="mast-num-badge">{displayNum || String(index + 1)}</div>
                      </div>

                      <div className="field-group">
                        <span className="field-label">Aktion</span>
                        <select
                          className="mast-input-base jsx-style-a7fd078f69"

                          value={m.aktion}
                          onChange={(e) => updateMast(originalIndex, 'aktion', e.target.value)}
                        >
                          <option value="Tausch">Tausch</option>
                          <option value="Montage">Montage</option>
                          <option value="Demontage">Demontage</option>
                          <option value={LK_SIKA_TAUSCH_ACTION}>{LK_SIKA_TAUSCH_ACTION}</option>
                        </select>
                      </div>

                      <div className="header-actions jsx-style-9863aa714c" >
                        <button
                          className="jsx-style-3c3439eaf6"
                          aria-label="Mast löschen"
                          onClick={() => {
                            const n = [...form.masten];
                            n.splice(originalIndex, 1);
                            setForm(prev => ({ ...prev, masten: n }));
                          }}
                        >
                          ×
                        </button>
                      </div>
                    </div>

                {/* BESTAND (ALT) */}
                {(m.aktion === "Tausch" || m.aktion === "Demontage") && (
                  <div className="alt-section">
                    <span className="jsx-style-cfc5f2cdf1" >BESTAND AM MAST (ALT)</span>
                    <div className="jsx-style-d1462ddc75" >
                      <div className="field-group jsx-style-8b190fcdbc" >
                        <span className="field-label">Alter Masttyp</span>
                        <select className="mast-input-base jsx-style-7d98474860"  value={m.mastTypAlt} onChange={(e) => updateMast(originalIndex, 'mastTypAlt', e.target.value)}>
                          <option value="Gerade">Gerade</option>
                          <option value="Gebogen">Gebogen</option>
                        </select>
                      </div>
                      <div className="field-group">
                        <span className="field-label">LPH Alt</span>
                        <input className="mast-input-base jsx-style-a774bc6da1"  value={m.lphAlt} onChange={(e) => updateMast(originalIndex, 'lphAlt', e.target.value)} />
                      </div>
                    </div>
                  </div>
                )}

                {/* PLANUNG (NEU) */}
                {(m.aktion === "Tausch" || m.aktion === "Montage" || m.aktion === LK_SIKA_TAUSCH_ACTION) && (
                  <div className={`neu-section ${getMastActionColorClass(m.aktion)}`}>
                    <span className="jsx-style-c07913b3d2" >NEUE INSTALLATION (NEU)</span>
                    <div className="jsx-style-0b6eb6d416" >
                      {m.aktion !== LK_SIKA_TAUSCH_ACTION && (
                       <div className="field-group jsx-style-9c4ffdcd37" >
                <span className="field-label">Neuer Masttyp</span>
                <select
                  className="mast-input-base"
                  value={m.mastTypNeu}
                  onChange={(e) => updateMast(originalIndex, 'mastTypNeu', e.target.value)}
                >
                  <option value="Gerade">Gerade</option>
                  <option value="Gebogen">Gebogen</option>
                </select>
              </div>
                      )}
                      <div className="field-group jsx-style-1a09413d37" >
                <span className="field-label">Leuchte</span>
                <select
                  className="mast-input-base jsx-style-7d98474860"

                  value={isCustomLeuchte ? "CUSTOM" : currentTyp}
                  onChange={(e) => {
                    const val = e.target.value;
                    const nl = m.leuchten ? [...m.leuchten] : [{ typ: "", lumen: "" }];
                    if (val === "CUSTOM") {
                      nl[0].typ = "";
                    } else {
                      nl[0].typ = val;
                      if (LEUCHTEN_DATA[val]) nl[0].lumen = LEUCHTEN_DATA[val];
                    }
                    updateMast(originalIndex, 'leuchten', nl);
                  }}
                >
                  <option value="">Wählen...</option>
                  {Object.keys(LEUCHTEN_DATA).map(t => <option key={t} value={t}>{t}</option>)}
                  <option value="CUSTOM">— Sonstiges (Freitext) —</option>
                </select>

                {(isCustomLeuchte || currentTyp === "") && (
                  <input
                    type="text"
                    className="mast-input-base jsx-style-eccb16da43"

                    placeholder="Eigene Leuchte bearbeiten..."
                    value={currentTyp}
                    onChange={(e) => {
                      const nl = m.leuchten ? [...m.leuchten] : [{ typ: "", lumen: "" }];
                      nl[0].typ = e.target.value;
                      updateMast(originalIndex, 'leuchten', nl);
                    }}
                  />
                )}
              </div>
                      {m.aktion !== LK_SIKA_TAUSCH_ACTION && <div className="field-group">
                <span className="field-label">LPH Neu</span>
                <input
                  className="mast-input-base jsx-style-73c84a2d4b"

                  value={m.lphNeu}
                  onChange={(e) => updateMast(originalIndex, 'lphNeu', e.target.value)}
                />
              </div>}
                      <div className="field-group">
                <span className="field-label">Lumen</span>
                <input
                  className="mast-input-base jsx-style-4706e1bb67"

                  value={m.leuchten && m.leuchten[0] ? m.leuchten[0].lumen : ""}
                  onChange={(e) => {
                    const nl = m.leuchten ? [...m.leuchten] : [{ typ: "", lumen: "" }];
                    nl[0].lumen = e.target.value;
                    updateMast(originalIndex, 'leuchten', nl);
                  }}
                />
              </div>
                    </div>
                  </div>
                )}
              </div>
            )})}
          </div>
        </>
      );
    })()}
  </div>
)}

{activeTab === "Aufmaß" && (
  <div className="masten-container aufmass-pane">

    {/* 1. ALLGEMEIN SEKTION */}
    <div className="aufmass-allgemein-row">
      <div className="aufmass-inline-field aufmass-inline-field-transport">
        <span className="aufmass-section-title">Transport:</span>
        <input
          type="text"
          inputMode="decimal"
          className="mast-input-base aufmass-input aufmass-input-transport"
          value={form.aufmass?.allgemein?.transport || ""}
          onChange={(e) => updateAufmassAllgemein('transport', e.target.value)}
        />
        <span className="aufmass-unit">Std</span>
      </div>

      <div className="aufmass-inline-field aufmass-inline-field-info">
        <span className="aufmass-section-title">Infos:</span>
        <textarea
          rows={1}
          className="mast-input-base aufmass-input aufmass-autogrow"
          placeholder="Anmerkungen zur Baustelle..."
          value={form.aufmass?.allgemein?.extraInfos || ""}
          onInput={autoResizeTextarea}
          onChange={(e) => {
            autoResizeTextarea(e);
            updateAufmassAllgemein('extraInfos', e.target.value);
          }}
        />
      </div>

      {normalizeProjectType(form.type) === "anfahrschaden" && (
        <label className="ans-toggle" title="LV-1.2.20 und LV-1.2.30 in der Abrechnung ein- oder ausblenden">
          <input
            type="checkbox"
            className="ans-toggle-input"
            checked={showAnfahrschadenPositionen}
            onChange={(e) => setShowAnfahrschadenPositionen(e.target.checked)}
          />
          <span className="ans-toggle-track" aria-hidden="true">
            <span className="ans-toggle-thumb" />
          </span>
          <span className="ans-toggle-label">Anfahrtspositionen abrechnen</span>
        </label>
      )}

      <div className="aufmass-date-field">
        <span className="aufmass-section-title">Einmessung weggeschickt:</span>
        <div className="aufmass-date-controls">
          <input
            type="text"
            inputMode="numeric"
            maxLength={10}
            className="mast-input-base aufmass-input aufmass-input-date"
            placeholder="dd.mm.yyyy"
            value={normalizeDateValue(form.aufmass?.allgemein?.einmessungWeggeschicktAm || "")}
            onChange={(e) => updateAufmassAllgemein('einmessungWeggeschicktAm', e.target.value)}
            onBlur={(e) => updateAufmassAllgemein('einmessungWeggeschicktAm', normalizeDateValue(e.target.value))}
          />
          <button
            type="button"
            className="aufmass-mini-btn"
            onClick={() => updateAufmassAllgemein('einmessungWeggeschicktAm', getTodayDateString())}
          >
            Heute
          </button>
        </div>
      </div>

      <div className="aufmass-date-field">
        <span className="aufmass-section-title">Materialbuchung erfolgt:</span>
        <div className="aufmass-date-controls">
          <input
            type="text"
            inputMode="numeric"
            maxLength={10}
            className="mast-input-base aufmass-input aufmass-input-date"
            placeholder="dd.mm.yyyy"
            value={normalizeDateValue(form.aufmass?.allgemein?.materialbuchungErfolgtAm || "")}
            onChange={(e) => updateAufmassAllgemein('materialbuchungErfolgtAm', e.target.value)}
            onBlur={(e) => updateAufmassAllgemein('materialbuchungErfolgtAm', normalizeDateValue(e.target.value))}
          />
          <button
            type="button"
            className="aufmass-mini-btn"
            onClick={() => updateAufmassAllgemein('materialbuchungErfolgtAm', getTodayDateString())}
          >
            Heute
          </button>
        </div>
      </div>

      <div className="aufmass-date-field">
        <span className="aufmass-section-title">Proforma Rechnung weggeschickt:</span>
        <div className="aufmass-date-controls">
          <input
            type="text"
            inputMode="numeric"
            maxLength={10}
            className="mast-input-base aufmass-input aufmass-input-date"
            placeholder="dd.mm.yyyy"
            value={normalizeDateValue(form.aufmass?.allgemein?.proformaRechnungWeggeschicktAm || "")}
            onChange={(e) => updateAufmassAllgemein('proformaRechnungWeggeschicktAm', e.target.value)}
            onBlur={(e) => updateAufmassAllgemein('proformaRechnungWeggeschicktAm', normalizeDateValue(e.target.value))}
          />
          <button
            type="button"
            className="aufmass-mini-btn"
            onClick={() => updateAufmassAllgemein('proformaRechnungWeggeschicktAm', getTodayDateString())}
          >
            Heute
          </button>
        </div>
      </div>

      <div className="aufmass-head-actions">
      <button
        className="aufmass-danger-btn"
        onClick={resetAufmassVonMasten}
      >
        <span>↻ Aufmaß komplett neu laden</span>
      </button>

      <details className="aufmass-summen-details">
        <summary className="aufmass-summen-summary">Summen</summary>
        <div className="aufmass-summen-content">
          <table className="jsx-style-f64e235f9e" >
            <thead>
              <tr className="jsx-style-7df23b2b9a" >
                <th className="jsx-style-4b31170ae8" >Material</th>
                <th className="jsx-style-dd65ba4af1" >ANS</th>
                <th className="jsx-style-431fbe98ce" >ÄND</th>
                <th className="jsx-style-83ce6ffe12" >ABR</th>
                <th className="jsx-style-dd65ba4af1" >ERW</th>
                <th className="jsx-style-7957a29b1a" >Gesamt</th>
              </tr>
            </thead>
            <tbody>
              <tr className="jsx-style-5717c1580c" >
                <td className="jsx-style-9e5016c726" >Kabel (m)</td>
                <td className="jsx-style-4a19539f1a" >
                  {kabelSummen.ans}
                </td>
                <td className="jsx-style-793662516e" >
                  {kabelSummen.aend}
                </td>
                <td className="jsx-style-3e8db55f00" >
                  {kabelSummen.abr}
                </td>
                <td className="jsx-style-4a19539f1a" >
                  {kabelSummen.erw}
                </td>
                <td className="jsx-style-b0e47dd93c" >
                  {kabelSummen.gesamt}
                </td>
              </tr>
              <tr className="jsx-style-5717c1580c" >
                <td className="jsx-style-9e5016c726" >Muffen (Stk)</td>
                <td className="jsx-style-4a19539f1a" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.muffenMontierenBis1m) || 0) + (Number(m.muffenMontierenUeber1m) || 0), 0) : 0}
                </td>
                <td className="jsx-style-793662516e" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.muffenMontierenTausch) || 0), 0) : 0}
                </td>
                <td className="jsx-style-3e8db55f00" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.muffenMontierenDemo) || 0), 0) : 0}
                </td>
                <td className="jsx-style-4a19539f1a" >{muffenErw.total}</td>
                <td className="jsx-style-b0e47dd93c" >
                  {muffenErw.total + (Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.muffenMontierenBis1m) || 0) + (Number(m.muffenMontierenUeber1m) || 0) + (Number(m.muffenMontierenDemo) || 0) + (Number(m.muffenMontierenTausch) || 0), 0) : 0)}
                </td>
              </tr>
              <tr>
                <td className="jsx-style-9e5016c726" >Endmuffen (Stk)</td>
                <td className="jsx-style-4a19539f1a" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.endmuffenAns) || 0), 0) : 0}
                </td>
                <td className="jsx-style-793662516e" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.endmuffenTausch) || 0), 0) : 0}
                </td>
                <td className="jsx-style-3e8db55f00" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.endmuffenDemo) || 0), 0) : 0}
                </td>
                <td className="jsx-style-4a19539f1a" >0</td>
                <td className="jsx-style-b0e47dd93c" >
                  {Array.isArray(form.aufmass?.masten) ? form.aufmass.masten.reduce((sum, m) => sum + (Number(m.endmuffenAns) || 0) + (Number(m.endmuffenTausch) || 0) + (Number(m.endmuffenDemo) || 0), 0) : 0}
                </td>
              </tr>
            </tbody>
          </table>
          {kabelSummen.nichtZugeordnet !== 0 && (
            <div>Kabel ohne zugeordnete Mastaktion: {kabelSummen.nichtZugeordnet} m</div>
          )}
        </div>
      </details>
      </div>
    </div>

    {/* 2. DYNAMISCHE MASTEN-KARTEN */}
    {Array.isArray(form.aufmass?.masten) && form.aufmass.masten.length > 0 ? (
      [...form.aufmass.masten]
        .sort((a, b) => {
          const sortA = getMastSortKey(a.mastLabel);
          const sortB = getMastSortKey(b.mastLabel);

          if (sortA.number !== sortB.number) return sortA.number - sortB.number;
          return sortA.suffixIndex - sortB.suffixIndex;
        })
        .map((m, index) => {
          const originalIndex = findOriginalIndexByMast(form.aufmass.masten, m);
          const matchedMastIndex = aufmassMastLinks[originalIndex];
          const displayNum = (() => {
            const parsed = parseMastLabel(m.mastLabel);
            if (parsed.number) return `${parsed.number}${parsed.suffix || ""}`;
            return String(m.mastLabel || "").replace(/^Mast\s*/i, "").trim();
          })();

          return (
            <div key={m.id || `aufmass-mast-${index + 1}`} className={`aufmass-mast-card ${getMastActionColorClass(m.aktion || "Montage")}`}>
              <div className="aufmass-card-header jsx-style-1878ea9f32" >

                <div className="aufmass-badge-container jsx-style-50a4752d45" >
                  <span className="aufmass-badge-label">MAST</span>
                  <div className="aufmass-badge-num">{displayNum || String(index + 1)}</div>
                </div>

                <div className="jsx-style-f7e49a7003" >
                  <select
                    className="mast-input-base jsx-style-500e41f06d"

                    value={m.aktion || "Montage"}
                    disabled={!canEditSharedMastData}
                    title={!canEditSharedMastData ? "Bearbeitungsrechte für Aufmaß und Masten erforderlich" : undefined}
                    onChange={(e) => updateAufmass(originalIndex, 'aktion', e.target.value)}
                  >
                    <option value="Montage">Montage</option>
                    <option value="Demontage">Demontage</option>
                    <option value="Tausch">Tausch</option>
                    <option value={LK_SIKA_TAUSCH_ACTION}>{LK_SIKA_TAUSCH_ACTION}</option>
                  </select>
                </div>

                {/* --- REGULÄR: MONTAGE / DEMONTAGE --- */}
                {m.aktion !== "Tausch" && m.aktion !== LK_SIKA_TAUSCH_ACTION && (
                  <div className="aufmass-flex-center jsx-style-abaad5ec62" >
                    <input
                      type="text"
                      className="mast-input-base jsx-style-dee6993130"

                      value={m.lichtpunkthoehe || ""}
                      disabled={!canEditSharedMastData}
                      onChange={(e) => updateAufmass(originalIndex, 'lichtpunkthoehe', e.target.value)}
                    />

                    <select
                        className="mast-input-base jsx-style-0b688c1f45"

                        value={m.aktion === "Demontage" ? (m.mastTypAlt || "Gerade") : (m.mastTypNeu || "Gerade")}
                        disabled={!canEditSharedMastData}
                        onChange={(e) => updateAufmass(originalIndex, m.aktion === "Demontage" ? 'mastTypAlt' : 'mastTypNeu', e.target.value)}
                    >
                        <option value="Gerade">Gerade</option>
                        <option value="Gebogen">Gebogen</option>
                    </select>

                    <select
                        className="mast-input-base jsx-style-1501f27acc"

                        value={m.aktion === "Demontage" ? (m.demontageTyp || "Fundament") : (m.montageTyp || "Fundament")}
                        onChange={(e) => updateAufmass(originalIndex, m.aktion === "Demontage" ? 'demontageTyp' : 'montageTyp', e.target.value)}
                    >
                      <option value="Fundament">Fundament</option>
                      <option value="PVC-Rohr">PVC-Rohr</option>
                      <option value="Flanschplatte">Flanschplatte</option>
                    </select>
                  </div>
                )}

                {/* --- SPEZIALFALL: TAUSCH --- */}
                {m.aktion === "Tausch" && (
                  <div className="aufmass-flex-center jsx-style-14273ac809" >

                    <div className="aufmass-flex-center jsx-style-31c6d8dda0" >
                      <span className="jsx-style-ce4e2e3fde" >Alt:</span>
                      <input type="text" className="mast-input-base jsx-style-00208b2145" disabled={!canEditSharedMastData} value={m.lphAlt || ""} onChange={(e) => updateAufmass(originalIndex, 'lphAlt', e.target.value)} />
                      <select className="mast-input-base jsx-style-a82a801ed0" disabled={!canEditSharedMastData} value={m.mastTypAlt || "Gerade"} onChange={(e) => updateAufmass(originalIndex, 'mastTypAlt', e.target.value)}>
                        <option value="Gerade">Gerade</option>
                        <option value="Gebogen">Gebogen</option>
                      </select>
                    </div>

                    <div className="aufmass-flex-center jsx-style-31c6d8dda0" >
                      <span className="jsx-style-ce4e2e3fde" >Neu:</span>
                      <input type="text" className="mast-input-base jsx-style-00208b2145" disabled={!canEditSharedMastData} value={m.lphNeu || ""} onChange={(e) => updateAufmass(originalIndex, 'lphNeu', e.target.value)} />
                      <select className="mast-input-base jsx-style-a82a801ed0" disabled={!canEditSharedMastData} value={m.mastTypNeu || "Gerade"} onChange={(e) => updateAufmass(originalIndex, 'mastTypNeu', e.target.value)}>
                        <option value="Gerade">Gerade</option>
                        <option value="Gebogen">Gebogen</option>
                      </select>
                    </div>

                    <div className="aufmass-flex-center jsx-style-8d0530164b" >
                      <select className="mast-input-base jsx-style-0b688c1f45"  value={m.tauschDemoTyp || "Fundament"} onChange={(e) => updateAufmass(originalIndex, 'tauschDemoTyp', e.target.value)}>
                        <option value="Fundament">Fund. (Alt)</option>
                        <option value="PVC-Rohr">PVC (Alt)</option>
                        <option value="Flanschplatte">Flansch (Alt)</option>
                      </select>

                      <select className="mast-input-base jsx-style-0b688c1f45"  value={m.tauschMontageTyp || "Fundament"} onChange={(e) => updateAufmass(originalIndex, 'tauschMontageTyp', e.target.value)}>
                        <option value="Fundament">Fund. (Neu)</option>
                        <option value="PVC-Rohr">PVC (Neu)</option>
                        <option value="Flanschplatte">Flansch (Neu)</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {matchedMastIndex < 0 && (
                <div className="aufmass-sync-warning">Kein eindeutig zugeordneter Mast im Masten-Tab: Änderungen bleiben nur im Aufmaß.</div>
              )}

              {/* ZEILE 2: CORE WORKFLOWS */}
              <div className="aufmass-grid-2col">
                <div className="aufmass-inner-block">
                  <div className="aufmass-row-justify">
                    <div className="jsx-style-7da84b59f4" >
                      <div className="aufmass-flex-center jsx-style-8778cad17d" >
                        <span className="jsx-style-6658e3873f" >Oberfläche:</span>
                        <select className="mast-input-base jsx-style-a21b1ebfcf"  value={normalizeSurfaceType(m.oberflaeche || "Grass")} onChange={(e) => updateAufmass(originalIndex, 'oberflaeche', normalizeSurfaceType(e.target.value))}>
                          {SURFACE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>

                        {normalizeSurfaceType(m.oberflaeche || "Grass") !== "Grass" && (
                          <>
                            <input type="text" inputMode="decimal" placeholder="X" className="mast-input-base jsx-style-4db5932d34"  value={m.oberflaecheX || ""} onChange={(e) => updateAufmass(originalIndex, 'oberflaecheX', e.target.value)} />
                            <span className="aufmass-text-subtle">×</span>
                            <input type="text" inputMode="decimal" placeholder="Y" className="mast-input-base jsx-style-4db5932d34"  value={m.oberflaecheY || ""} onChange={(e) => updateAufmass(originalIndex, 'oberflaecheY', e.target.value)} />
                          </>
                        )}

                        <button
                          type="button"
                          className="aufmass-surface-action"
                          onClick={() => addExtraOberflaeche(originalIndex)}
                          title="Weitere Oberfläche hinzufügen"
                        >
                          +
                        </button>
                      </div>

                        {normalizeExtraSurfaces(m.oberflaechenExtra).map((extra, extraIndex) => (
                          <div key={extra.id || `${originalIndex}-${extraIndex}`} className="aufmass-flex-center jsx-style-8778cad17d" >
                            <select className="mast-input-base jsx-style-165e17e52f"  value={normalizeSurfaceType(extra.typ || "Platten")} onChange={(e) => updateExtraOberflaeche(originalIndex, extraIndex, 'typ', e.target.value)}>
                              {SURFACE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                            {normalizeSurfaceType(extra.typ || "Platten") !== "Grass" && (
                              <>
                                <input type="text" inputMode="decimal" placeholder="X" className="mast-input-base jsx-style-4db5932d34"  value={extra.x || ""} onChange={(e) => updateExtraOberflaeche(originalIndex, extraIndex, 'x', e.target.value)} />
                                <span className="aufmass-text-subtle">×</span>
                                <input type="text" inputMode="decimal" placeholder="Y" className="mast-input-base jsx-style-4db5932d34"  value={extra.y || ""} onChange={(e) => updateExtraOberflaeche(originalIndex, extraIndex, 'y', e.target.value)} />
                              </>
                            )}
                            <button
                              type="button"
                              className="aufmass-surface-action aufmass-surface-action-remove"
                              onClick={() => removeExtraOberflaeche(originalIndex, extraIndex)}
                              title="Oberfläche entfernen"
                            >
                              -
                            </button>
                          </div>
                        ))}

                        <span className="jsx-style-704e32ff91" >
                          Gesamtfläche: {(() => {
                            const base = normalizeSurfaceType(m.oberflaeche || "Grass") !== "Grass"
                              ? calculateArea(m.oberflaecheX, m.oberflaecheY)
                              : 0;
                            const extraTotal = normalizeExtraSurfaces(m.oberflaechenExtra).reduce((sum, entry) => {
                              if (normalizeSurfaceType(entry.typ) === "Grass") return sum;
                              return sum + calculateArea(entry.x, entry.y);
                            }, 0);
                            return (base + extraTotal).toFixed(2);
                          })()} m²
                        </span>
                    </div>
                  </div>

                  <div className="aufmass-kabel-zone">
                    <div className="aufmass-kabel-field">
                      <div className="aufmass-flex-center jsx-style-8778cad17d" >
                        <span>Kabel:</span>
                        <input type="text" inputMode="decimal" className="mast-input-base jsx-style-ff78494265"  placeholder="0" value={m.aufmassKabel || ""} onChange={(e) => updateAufmass(originalIndex, 'aufmassKabel', e.target.value)} />
                        <span className="aufmass-text-subtle">m</span>
                      </div>
                      {m.aktion === "Montage" && (
                        <div className="aufmass-flex-center jsx-style-8778cad17d">
                          <span>Kabel ERW:</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-ff78494265" placeholder="0" value={m.aufmassKabelErw || ""} onChange={(e) => updateAufmass(originalIndex, 'aufmassKabelErw', e.target.value)} />
                          <span className="aufmass-text-subtle">m</span>
                        </div>
                      )}
                    </div>
                    <div className="aufmass-sondersachen-stack">
                      <details className="aufmass-sondersachen-dropdown">
                        <summary className="aufmass-sondersachen-summary">Sondersachen HSW</summary>
                        <div className="aufmass-sondersachen-content">
                          <div className="aufmass-row-justify">
                            <span className="jsx-style-53e65376d8" >Rasenkanten:</span>
                            <div className="aufmass-flex-center jsx-style-d95c4f57ba" >
                              <input type="text" inputMode="decimal" placeholder="0" className="mast-input-base jsx-style-63f2c646a7"  value={m.sondersacheRasenkante || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheRasenkante', e.target.value)} />
                              <span className="aufmass-text-subtle jsx-style-71ccd93488" >Stk</span>
                            </div>
                          </div>
                          <div className="aufmass-row-justify">
                            <span className="jsx-style-53e65376d8" >Bordsteine:</span>
                            <div className="aufmass-flex-center jsx-style-d95c4f57ba" >
                              <input type="text" inputMode="decimal" placeholder="0" className="mast-input-base jsx-style-63f2c646a7"  value={m.sondersacheBordstein || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheBordstein', e.target.value)} />
                              <span className="aufmass-text-subtle jsx-style-71ccd93488" >Stk</span>
                            </div>
                          </div>
                          <div className="aufmass-row-justify">
                            <span className="jsx-style-53e65376d8" >Rinnenfluss:</span>
                            <div className="aufmass-flex-center jsx-style-e373425dee" >
                              <input type="text" inputMode="decimal" placeholder="X" className="mast-input-base jsx-style-faa04428f8"  value={m.sondersacheRinnenflussX || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheRinnenflussX', e.target.value)} />
                              <span className="aufmass-text-subtle jsx-style-71ccd93488" >×</span>
                              <input type="text" inputMode="decimal" placeholder="Y" className="mast-input-base jsx-style-faa04428f8"  value={m.sondersacheRinnenflussY || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheRinnenflussY', e.target.value)} />
                              <span className="aufmass-text-subtle jsx-style-71ccd93488" >m²</span>
                            </div>
                          </div>
                          <div className="jsx-style-72b6ea2afb" >
                            Gesamtfläche: {calculateArea(m.sondersacheRinnenflussX, m.sondersacheRinnenflussY).toFixed(2)} m²
                          </div>
                        </div>
                      </details>
                    <details className="aufmass-sondersachen-dropdown">
                      <summary className="aufmass-sondersachen-summary">Sondersachen Müller</summary>
                      <div className="aufmass-sondersachen-content">
                        <div className="aufmass-row-justify">
                          <span className="jsx-style-53e65376d8" >Rasenkanten:</span>
                          <div className="aufmass-flex-center jsx-style-d95c4f57ba" >
                            <input type="text" inputMode="decimal" placeholder="0" className="mast-input-base jsx-style-63f2c646a7"  value={m.sondersacheMuellerRasenkante || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheMuellerRasenkante', e.target.value)} />
                            <span className="aufmass-text-subtle jsx-style-71ccd93488" >Stk</span>
                          </div>
                        </div>
                        <div className="aufmass-row-justify">
                          <span className="jsx-style-53e65376d8" >Bordsteine:</span>
                          <div className="aufmass-flex-center jsx-style-d95c4f57ba" >
                            <input type="text" inputMode="decimal" placeholder="0" className="mast-input-base jsx-style-63f2c646a7"  value={m.sondersacheMuellerBordstein || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheMuellerBordstein', e.target.value)} />
                            <span className="aufmass-text-subtle jsx-style-71ccd93488" >m</span>
                          </div>
                        </div>
                        <div className="aufmass-row-justify">
                          <span className="jsx-style-53e65376d8" >Rinnenfluss:</span>
                          <div className="aufmass-flex-center jsx-style-e373425dee" >
                            <input type="text" inputMode="decimal" placeholder="X" className="mast-input-base jsx-style-faa04428f8"  value={m.sondersacheMuellerRinnenflussX || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheMuellerRinnenflussX', e.target.value)} />
                            <span className="aufmass-text-subtle jsx-style-71ccd93488" >×</span>
                            <input type="text" inputMode="decimal" placeholder="Y" className="mast-input-base jsx-style-faa04428f8"  value={m.sondersacheMuellerRinnenflussY || ""} onChange={(e) => updateAufmass(originalIndex, 'sondersacheMuellerRinnenflussY', e.target.value)} />
                            <span className="aufmass-text-subtle jsx-style-71ccd93488" >m²</span>
                          </div>
                        </div>
                        <div className="jsx-style-72b6ea2afb" >
                          Gesamtfläche: {calculateArea(m.sondersacheMuellerRinnenflussX, m.sondersacheMuellerRinnenflussY).toFixed(2)} m²
                        </div>
                      </div>
                    </details>
                    {["Montage", "Demontage", "Tausch", LK_SIKA_TAUSCH_ACTION].includes(m.aktion) && (
                      <details className="aufmass-sondersachen-dropdown aufmass-sondersachen-dropdown-aktion">
                        <summary className="aufmass-sondersachen-summary">Untermenü</summary>
                        <div className="aufmass-sondersachen-content">
                          <div className="aufmass-sondersachen-submenu-fields">
                            {m.aktion !== LK_SIKA_TAUSCH_ACTION && (
                              <>
                                <span>LK montieren (Stk):</span>
                                <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.lkMontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'lkMontieren', e.target.value)} />
                                <span>LK demontieren (Stk):</span>
                                <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.lkDemontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'lkDemontieren', e.target.value)} />
                                <span>LK tauschen (Stk):</span>
                                <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.lkTauschen || ""} onChange={(e) => updateAufmass(originalIndex, 'lkTauschen', e.target.value)} />
                                <span>SiKa montieren (Stk):</span>
                                <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.sikaMontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'sikaMontieren', e.target.value)} />
                                <span>SiKa demontieren (Stk):</span>
                                <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.sikaDemontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'sikaDemontieren', e.target.value)} />
                                <span>SiKa tauschen (Stk):</span>
                                <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.sikaTauschen || ""} onChange={(e) => updateAufmass(originalIndex, 'sikaTauschen', e.target.value)} />
                              </>
                            )}
                            <span>Ausleger montieren (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.auslegerMontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'auslegerMontieren', e.target.value)} />
                            <span>Ausleger demontieren (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.auslegerDemontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'auslegerDemontieren', e.target.value)} />
                            <span>Steckdosenanschluss montieren (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-678fbde929" value={m.steckdosenanschlussMontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'steckdosenanschlussMontieren', e.target.value)} />
                          </div>
                        </div>
                      </details>
                    )}
                    </div>
                  </div>
                </div>

                <div className="aufmass-inner-block jsx-style-c2eb4821f7" >
                  {m.aktion === "Montage" && (
                    <div className="aufmass-grid-2col jsx-style-082afe2af6" >
                      <div className="aufmass-anschluss-col">
                        <div className="aufmass-row-justify">
                          <span className="jsx-style-0f992c60b6" >Anschluss bis 1m (Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-6cda3880f9"  placeholder="0" value={m.netzanschlussBis1m || ""} onChange={(e) => updateAufmass(originalIndex, 'netzanschlussBis1m', e.target.value)} />
                        </div>
                        {Number(m.netzanschlussBis1m) > 0 && (
                          <div className="aufmass-sub-muffen-montage">
                            <span className="jsx-style-c38c2c413d" >Muffen mont.:</span>
                            <input type="number" className="mast-input-base jsx-style-b1c02c9be1"  placeholder="0" value={m.muffenMontierenBis1m || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenMontierenBis1m', e.target.value)} />
                          </div>
                        )}
                      </div>

                      <div className="aufmass-anschluss-col-right">
                        <div className="aufmass-row-justify">
                          <span className="jsx-style-0f992c60b6" >Netzanschluss &gt;1m (Stk):</span>
                          <input
                            type="number"
                            className="mast-input-base jsx-style-6cda3880f9"
                            placeholder="0"
                            value={m.netzanschlussUeber1m || ""}
                            onChange={(e) => updateAufmass(originalIndex, 'netzanschlussUeber1m', e.target.value)}
                            onBlur={(e) => {
                              const suggestion = getKabelverlegenMastSuggestion(m.grabenKabelverlegen, e.currentTarget.value, m.grabenKabelverlegenErw);
                              if (suggestion !== null) updateAufmass(originalIndex, 'grabenKabelverlegen', suggestion);
                            }}
                          />
                        </div>
                        {Number(m.netzanschlussUeber1m) > 0 && (
                          <div className="aufmass-sub-graben-details">
                            <span>Muffen mont. (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-b1c02c9be1"  value={m.muffenMontierenUeber1m || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenMontierenUeber1m', e.target.value)} />
                            <span>Muffen mont. ERW (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-b1c02c9be1" value={m.muffenMontierenErw || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenMontierenErw', e.target.value)} />
                            <span>Graben (m):</span>
                            <input type="text" inputMode="decimal" className="mast-input-base jsx-style-b1c02c9be1"  value={m.grabenTiefeBreite || ""} onChange={(e) => updateAufmass(originalIndex, 'grabenTiefeBreite', e.target.value)} />
                            <span>Kabel verlegen Mast (m):</span>
                            <input type="text" inputMode="decimal" className="mast-input-base jsx-style-b1c02c9be1"  value={m.grabenKabelverlegen || ""} onChange={(e) => updateAufmass(originalIndex, 'grabenKabelverlegen', e.target.value)} />
                            <span>Kabel verlegen Graben (m):</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="mast-input-base jsx-style-b1c02c9be1"
                              value={m.grabenKabelverlegenErw || ""}
                              onChange={(e) => updateAufmass(originalIndex, 'grabenKabelverlegenErw', e.target.value)}
                              onBlur={(e) => {
                                const suggestion = getKabelverlegenMastSuggestion(m.grabenKabelverlegen, m.netzanschlussUeber1m, e.currentTarget.value);
                                if (suggestion !== null) updateAufmass(originalIndex, 'grabenKabelverlegen', suggestion);
                              }}
                            />
                            <span>Montagegrube (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-b1c02c9be1"  value={m.montagegrube || ""} onChange={(e) => updateAufmass(originalIndex, 'montagegrube', e.target.value)} />
                            <span>Boden-rakete für Schutzrohr bis d90 (m):</span>
                            <input type="text" inputMode="decimal" className="mast-input-base jsx-style-b1c02c9be1" value={m.bodenraketeAns || ""} onChange={(e) => updateAufmass(originalIndex, 'bodenraketeAns', e.target.value)} />
                            <span>Endmuffen (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-b1c02c9be1"  value={m.endmuffenAns || ""} onChange={(e) => updateAufmass(originalIndex, 'endmuffenAns', e.target.value)} />
                            <span>Muffen demont. (Stk):</span>
                            <input type="number" className="mast-input-base jsx-style-b1c02c9be1"  value={m.muffenDemoMontage || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenDemoMontage', e.target.value)} />
                            <span className="jsx-style-eb62451034" >Graben-Oberflächen (m je Typ):</span>
                            <div className="jsx-style-72c3e2f9a7" >{renderGrabenOberflaechenEditor(originalIndex, m, 'grabenOberflaechenAns')}</div>
                            {Number(m.montagegrube) > 0 && (
                              <div className="jsx-style-72c3e2f9a7" >{renderMontagegrubeOberflaechenEditor(originalIndex, m, 'montagegrubeOberflaechenAns', m.montagegrube)}</div>
                            )}
                          </div>
                        )}
                        <div className="jsx-style-f0642b9134" >
                          Gräben über 25 m und ihre zugeordneten Oberflächen zählen zu ERW; die Montagegrube bleibt bei ANS.
                        </div>
                      </div>
                    </div>
                  )}

                  {m.aktion === "Demontage" && (
                    <>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-6c7f14a2c7" >Netzanschluss demontieren (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.netzanschlussDemoAnzahl || ""} onChange={(e) => updateAufmass(originalIndex, 'netzanschlussDemoAnzahl', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-6c7f14a2c7" >Kabelanschluss (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.kabelanschlussAbr || ""} onChange={(e) => updateAufmass(originalIndex, 'kabelanschlussAbr', e.target.value)} />
                      </div>
                      {(Number(m.netzanschlussDemoAnzahl) > 0 || Number(m.kabelanschlussAbr) > 0) && (
                        <div className="aufmass-demo-block">
                          <span>Muffen montieren (Neu-Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.muffenMontierenDemo || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenMontierenDemo', e.target.value)} />
                          <span>Endmuffen (Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.endmuffenDemo || ""} onChange={(e) => updateAufmass(originalIndex, 'endmuffenDemo', e.target.value)} />
                        </div>
                      )}

                      {(Number(m.netzanschlussDemoAnzahl) > 0 || Number(m.kabelanschlussAbr) > 0) && (
                      <details className="aufmass-position-details aufmass-position-details-demo jsx-style-9a703b5cf2" >
                        <summary className="jsx-style-a410d9fcc5" >Positionen ABR</summary>
                        <div className="aufmass-demo-block jsx-style-980fcfa42c" >
                          <span>Graben (m):</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-678fbde929"  value={m.grabenTiefeBreiteDemo || ""} onChange={(e) => updateAufmass(originalIndex, 'grabenTiefeBreiteDemo', e.target.value)} />
                          <span>Kabelverlegen (m):</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-678fbde929"  value={m.grabenKabelverlegenDemo || ""} onChange={(e) => updateAufmass(originalIndex, 'grabenKabelverlegenDemo', e.target.value)} />
                          <span>Montagegrube (Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.montagegrubeDemo || ""} onChange={(e) => updateAufmass(originalIndex, 'montagegrubeDemo', e.target.value)} />
                          <span>Boden-rakete für Schutzrohr bis d90 (m):</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-678fbde929" value={m.bodenraketeAbr || ""} onChange={(e) => updateAufmass(originalIndex, 'bodenraketeAbr', e.target.value)} />
                          <span>Muffen demontieren (Alt-Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.muffenDemo || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenDemo', e.target.value)} />
                          <span className="jsx-style-eb62451034" >Graben-Oberflächen (m je Typ):</span>
                          <div className="jsx-style-72c3e2f9a7" >{renderGrabenOberflaechenEditor(originalIndex, m, 'grabenOberflaechenAbr')}</div>
                          {Number(m.montagegrubeDemo) > 0 && (
                            <div className="jsx-style-72c3e2f9a7" >{renderMontagegrubeOberflaechenEditor(originalIndex, m, 'montagegrubeOberflaechenAbr', m.montagegrubeDemo)}</div>
                          )}
                        </div>
                      </details>
                      )}
                    </>
                  )}

                  {m.aktion === "Tausch" && (
                    <>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-5581f7a85c" >Kabel an-/abklemmen (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.kabelAnAbklemmenAnzahl || ""} onChange={(e) => updateAufmass(originalIndex, 'kabelAnAbklemmenAnzahl', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-5581f7a85c" >Kabelanschluss (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.kabelanschlussAend || ""} onChange={(e) => updateAufmass(originalIndex, 'kabelanschlussAend', e.target.value)} />
                      </div>
                      {(Number(m.kabelAnAbklemmenAnzahl) > 0 || Number(m.kabelanschlussAend) > 0) && (
                        <div className="aufmass-tausch-block">
                          <span>Muffen montieren (Neu-Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.muffenMontierenTausch || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenMontierenTausch', e.target.value)} />
                          <span>Muffen demontieren (Alt-Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.muffenDemoTausch || ""} onChange={(e) => updateAufmass(originalIndex, 'muffenDemoTausch', e.target.value)} />
                        </div>
                      )}

                      {(Number(m.kabelAnAbklemmenAnzahl) > 0 || Number(m.kabelanschlussAend) > 0) && (
                      <details className="aufmass-position-details aufmass-position-details-tausch jsx-style-9a703b5cf2" >
                        <summary className="jsx-style-8770820093" >Positionen ÄND</summary>
                        <div className="aufmass-tausch-block jsx-style-980fcfa42c" >
                          <span>Graben (m):</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-678fbde929"  value={m.grabenTiefeBreiteTausch || ""} onChange={(e) => updateAufmass(originalIndex, 'grabenTiefeBreiteTausch', e.target.value)} />
                          <span>Kabelverlegen (m):</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-678fbde929"  value={m.grabenKabelverlegenTausch || ""} onChange={(e) => updateAufmass(originalIndex, 'grabenKabelverlegenTausch', e.target.value)} />
                          <span>Montagegrube (Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.montagegrubeTausch || ""} onChange={(e) => updateAufmass(originalIndex, 'montagegrubeTausch', e.target.value)} />
                          <span>Boden-rakete für Schutzrohr bis d90 (m):</span>
                          <input type="text" inputMode="decimal" className="mast-input-base jsx-style-678fbde929" value={m.bodenraketeAend || ""} onChange={(e) => updateAufmass(originalIndex, 'bodenraketeAend', e.target.value)} />
                          <span>Endmuffen (Stk):</span>
                          <input type="number" className="mast-input-base jsx-style-678fbde929"  value={m.endmuffenTausch || ""} onChange={(e) => updateAufmass(originalIndex, 'endmuffenTausch', e.target.value)} />
                          <span className="jsx-style-eb62451034" >Graben-Oberflächen (m je Typ):</span>
                          <div className="jsx-style-72c3e2f9a7" >{renderGrabenOberflaechenEditor(originalIndex, m, 'grabenOberflaechenAend')}</div>
                          {Number(m.montagegrubeTausch) > 0 && (
                            <div className="jsx-style-72c3e2f9a7" >{renderMontagegrubeOberflaechenEditor(originalIndex, m, 'montagegrubeOberflaechenAend', m.montagegrubeTausch)}</div>
                          )}
                        </div>
                      </details>
                      )}
                    </>
                  )}

                  {m.aktion === LK_SIKA_TAUSCH_ACTION && (
                    <>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-0c096866c7" >LK montieren (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.lkMontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'lkMontieren', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-0c096866c7" >LK demontieren (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.lkDemontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'lkDemontieren', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-0c096866c7" >LK tauschen (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.lkTauschen || ""} onChange={(e) => updateAufmass(originalIndex, 'lkTauschen', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-0c096866c7" >SiKa montieren (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.sikaMontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'sikaMontieren', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-0c096866c7" >SiKa demontieren (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.sikaDemontieren || ""} onChange={(e) => updateAufmass(originalIndex, 'sikaDemontieren', e.target.value)} />
                      </div>
                      <div className="aufmass-row-justify">
                        <span className="jsx-style-0c096866c7" >SiKa tauschen (Stk):</span>
                        <input type="number" className="mast-input-base jsx-style-a014a6fe58"  placeholder="0" value={m.sikaTauschen || ""} onChange={(e) => updateAufmass(originalIndex, 'sikaTauschen', e.target.value)} />
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* ZEILE 3: COMPACT FOOTER */}
              <div className="aufmass-card-footer">
                <div className="aufmass-handarbeit-badge">
                  <div className="aufmass-flex-center jsx-style-8778cad17d" >
                    <span>Handarbeit:</span>
                    <input type="text" inputMode="decimal" className="mast-input-base jsx-style-d486666084" placeholder="0" value={m.handarbeitStd || ""} onChange={(e) => updateAufmass(originalIndex, 'handarbeitStd', e.target.value)}  />
                    <span className="aufmass-text-muted jsx-style-0f992c60b6" >Std</span>
                  </div>

                </div>

                <div className="aufmass-flex-center jsx-style-8b190fcdbc" >
                  <span className="jsx-style-f9413532db" >Notiz:</span>
                  <textarea
                    rows={1}
                    className="mast-input-base aufmass-autogrow jsx-style-25c4e73d2d"

                    placeholder="Besonderheiten eintragen..."
                    onInput={autoResizeTextarea}
                    value={m.aufmassNotiz || ""}
                    onChange={(e) => {
                      autoResizeTextarea(e);
                      updateAufmass(originalIndex, 'aufmassNotiz', e.target.value);
                    }}
                  />
                </div>
              </div>

            </div>
          )
        })
    ) : (
      <div className="jsx-style-8b82af4b56" >
        <p className="jsx-style-c38c2c413d" >Warte auf Masten...</p>
      </div>
    )}

    <div className="aufmass-mast-card aufmass-add-card">
      <button
        ref={aufmassAddButtonRef}
        type="button"
        className="aufmass-add-button"
        disabled={!canEditSharedMastData}
        onClick={() => setAufmassMastDialogOpen(true)}
      >
        + Weitere Masten hinzufügen
      </button>
      {!canEditSharedMastData && <span>Bearbeitungsrechte für Aufmaß und Masten erforderlich.</span>}
    </div>

    {aufmassMastDialogOpen && canEditSharedMastData && createPortal(
      <div className="app-dialog-backdrop aufmass-mast-dialog-backdrop" onClick={() => { setAufmassMastDialogOpen(false); aufmassAddButtonRef.current?.focus(); }}>
        <section
          className="app-dialog aufmass-mast-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="aufmass-mast-dialog-title"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setAufmassMastDialogOpen(false);
              aufmassAddButtonRef.current?.focus();
            } else if (event.key === "Tab") {
              const focusable = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
              if (focusable.length && event.shiftKey && document.activeElement === focusable[0]) {
                event.preventDefault();
                focusable[focusable.length - 1].focus();
              } else if (focusable.length && !event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
                event.preventDefault();
                focusable[0].focus();
              }
            }
          }}
        >
          <div className="aufmass-mast-dialog-header">
            <h2 id="aufmass-mast-dialog-title">Masten hinzufügen</h2>
            <button type="button" className="app-dialog-button app-dialog-button-secondary" onClick={() => { setAufmassMastDialogOpen(false); aufmassAddButtonRef.current?.focus(); }}>Schließen</button>
          </div>
          <MastBatchForm
            initialNumbers={String(nextMastNumber(form.masten || [], form.aufmass?.masten || []))}
            autoFocus
            onAdd={(masten) => addBatchMasten(masten, true)}
          />
        </section>
      </div>,
      document.getElementById("root")
    )}

    {can("nachkalkulation") && (
    <div className="jsx-style-c5a03beee0" >
      <h4 className="jsx-style-1e17854cb8" >Nachkalkulation</h4>

      <div className="jsx-style-441a2fb9a6" >
        <div>
          <span className="jsx-style-8753e559e8" >Stunden</span>
          <input
            type="text"
            inputMode="decimal"
            className="mast-input-base jsx-style-7d98474860"
            value={nachkalkulation.stunden || ''}
            onChange={(e) => updateNachkalkulation('stunden', e.target.value)}
            placeholder="z. B. 42"

          />
        </div>
        <div>
          <span className="jsx-style-8753e559e8" >Gesamtsumme HSW</span>
          <input
            type="text"
            inputMode="decimal"
            className="mast-input-base jsx-style-7d98474860"
            value={nachkalkulation.gesamtHsw || ''}
            onChange={(e) => updateNachkalkulation('gesamtHsw', e.target.value)}
            placeholder="z. B. 4200"

          />
        </div>
        <div>
          <span className="jsx-style-8753e559e8" >Gesamtsumme Müller</span>
          <input
            type="text"
            inputMode="decimal"
            className="mast-input-base jsx-style-7d98474860"
            value={nachkalkulation.gesamtMueller || ''}
            onChange={(e) => updateNachkalkulation('gesamtMueller', e.target.value)}
            placeholder="z. B. 3100"

          />
        </div>
        <div>
          <span className="jsx-style-8753e559e8" >Sub-/Fremdkosten</span>
          <input
            type="text"
            inputMode="decimal"
            className="mast-input-base jsx-style-7d98474860"
            value={nachkalkulation.subKosten || ''}
            onChange={(e) => updateNachkalkulation('subKosten', e.target.value)}
            placeholder="z. B. 1800"

          />
        </div>
      </div>

      <div className="jsx-style-181fb5ab92" >
        <div className="jsx-style-cbf4c4017b" >
          <div className="jsx-style-24206981e1" >Kombinierte Gesamtsumme (brutto)</div>
          <strong className="jsx-style-ab70b53473" >{formatEuro(nachkalkGesamtBrutto)}</strong>
        </div>
        <div className="jsx-style-cbf4c4017b" >
          <div className="jsx-style-24206981e1" >Gesamtsumme nach Subkosten (netto)</div>
          <strong className="jsx-style-ab70b53473" >{formatEuro(nachkalkGesamt)}</strong>
        </div>
        <div className="jsx-style-cbf4c4017b" >
          <div className="jsx-style-24206981e1" >Dein Stundenlohn (netto / Stunden)</div>
          <strong className="jsx-style-f61f4b2d9b" style={{ color: getProfitabilityColor(stundenlohnKombiniert, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}>{stundenlohnKombiniert.toFixed(2)} EUR/h</strong>
        </div>
        <div className="jsx-style-cbf4c4017b" >
          <div className="jsx-style-24206981e1" >Bewertung</div>
          <strong className="jsx-style-f61f4b2d9b" style={{ color: getProfitabilityColor(stundenlohnKombiniert, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}>{stundenlohnStatus}</strong>
        </div>
      </div>

      <div className="jsx-style-1bdbeb568e" >
        <span>Differenz zu 56,00 EUR/h: <strong style={{ color: stundenlohnDiffMin >= 0 ? '#4ade80' : '#f87171' }}>{stundenlohnDiffMin >= 0 ? '+' : ''}{stundenlohnDiffMin.toFixed(2)} EUR/h</strong></span>
        <span>Differenz zu 59,00 EUR/h: <strong style={{ color: stundenlohnDiffNormal >= 0 ? '#4ade80' : '#f87171' }}>{stundenlohnDiffNormal >= 0 ? '+' : ''}{stundenlohnDiffNormal.toFixed(2)} EUR/h</strong></span>
        <span>Differenz zu 68,90 EUR/h: <strong style={{ color: stundenlohnDiffVeryGood >= 0 ? '#4ade80' : '#f87171' }}>{stundenlohnDiffVeryGood >= 0 ? '+' : ''}{stundenlohnDiffVeryGood.toFixed(2)} EUR/h</strong></span>
      </div>

      <div className="jsx-style-f87fde4379" >
        <span>Differenz Netto-Gesamtsumme zu Minimum: <strong style={{ color: gesamtDiffToMin >= 0 ? '#4ade80' : '#f87171' }}>{gesamtDiffToMin >= 0 ? '+' : ''}{formatEuro(gesamtDiffToMin)}</strong></span>
        <span>Differenz Netto-Gesamtsumme zu Maximum: <strong style={{ color: gesamtDiffToMax >= 0 ? '#4ade80' : '#f87171' }}>{gesamtDiffToMax >= 0 ? '+' : ''}{formatEuro(gesamtDiffToMax)}</strong></span>
      </div>

    </div>
    )}
  </div>
)}

{activeTab === 'Abrechnung' && (
  <div className="jsx-style-8111c76a07" >
    <h2 className="jsx-style-341b50c681" >Abrechnungs-Details</h2>

    {/* ABRECHNUNGSPOSITIONEN */}
    {(() => {
      const num = (val) => Number(String(val || '').replace(',', '.')) || 0;

      const createLkSikaBuckets = () => LK_SIKA_HSW_FIELDS.reduce((acc, field) => {
        acc[field.key] = { title: field.title, total: 0, items: [] };
        return acc;
      }, {});

      const createMastLvBuckets = () => MAST_LV_POSITION_DEFS.reduce((acc, def) => {
        acc[def.key] = { title: def.title, total: 0, items: [] };
        return acc;
      }, {});

      const buildData = () => ({
        surfaces: {},
        linear: {},
        stoerungseinsatzGefahrImVerzug: { title: "Störungseinsatz Gefahr im Verzug", total: 0, items: [] },
        mitarbeiterUndGeraete: { title: "Kfz-, Geräte- und Mitarbeitereinsatz", total: 0, items: [] },
        kabel: { title: "Kabel An-/Abklemmen (Stk)", total: 0, items: [] },
        kabelanschlussAend: { title: "Kabelanschluss ÄND (Stk)", total: 0, items: [] },
        kabelanschlussAbr: { title: "Kabelanschluss ABR (Stk)", total: 0, items: [] },
        muffenMontierenUeber1m: { title: "Muffen montieren ANS(Stk)", total: 0, items: [] },
        muffenMontierenErw: { title: "Muffen montieren ERW (Stk)", total: 0, items: [] },
        muffenMontierenTausch: { title: "Muffen montieren ÄND(Stk)", total: 0, items: [] },
        muffenMontierenDemo: { title: "Muffen montieren ABR(Stk)", total: 0, items: [] },
        muffenDemoMontage: { title: "Muffen demontieren ANS(Stk)", total: 0, items: [] },
        muffenDemo: { title: "Muffen demontieren ABR(Stk)", total: 0, items: [] },
        muffenDemoTausch: { title: "Muffen demontieren ÄND(Stk)", total: 0, items: [] },
        endmuffenAns: { title: "Endmuffen ANS (Stk)", total: 0, items: [] },
        endmuffenAend: { title: "Endmuffen ÄND (Stk)", total: 0, items: [] },
        endmuffenAbr: { title: "Endmuffen ABR (Stk)", total: 0, items: [] },
        netzAns: { title: "Netzanschluss montieren ANS", total: 0, items: [] },
        kabelanschlussAns: { title: "Kabelanschluss ANS", total: 0, items: [] },
        netzDemo: { title: "Netzanschluss demontieren (Stk)", total: 0, items: [] },
        grabenAns: { title: "Graben ANS (m)", total: 0, items: [] },
        grabenErw: { title: "Graben ERW (m)", total: 0, items: [] },
        grabenAend: { title: "Graben ÄND (m)", total: 0, items: [] },
        grabenAbr: { title: "Graben ABR (m)", total: 0, items: [] },
        kabelverlegenAns: { title: "Kabelverlegen ANS (m)", total: 0, items: [] },
        kabelverlegenAend: { title: "Kabelverlegen ÄND (m)", total: 0, items: [] },
        kabelverlegenAbr: { title: "Kabelverlegen ABR (m)", total: 0, items: [] },
        kabelverlegenErw: { title: "Kabel verlegen ERW (m)", total: 0, items: [] },
        bodenraketeAns: { title: "Boden-rakete für Schutzrohr bis d90 ANS (m)", total: 0, items: [] },
        bodenraketeAend: { title: "Boden-rakete für Schutzrohr bis d90 ÄND (m)", total: 0, items: [] },
        bodenraketeAbr: { title: "Boden-rakete für Schutzrohr bis d90 ABR (m)", total: 0, items: [] },
        montagegrubeAns: { title: "Montagegrube ANS (Stk)", total: 0, items: [] },
        montagegrubeAend: { title: "Montagegrube ÄND (Stk)", total: 0, items: [] },
        montagegrubeAbr: { title: "Montagegrube ABR (Stk)", total: 0, items: [] },
        handarbeitStd: { title: "Handarbeit (Std)", total: 0, items: [] },
        transport: { title: "Transport (Std)", total: 0, items: [] },
        mastLv: createMastLvBuckets(),
        ...createLkSikaBuckets()
      });

      const dataHsw = buildData();
      const dataMueller = buildData();

      if (normalizeProjectType(form.type) === "anfahrschaden") {
        dataHsw.stoerungseinsatzGefahrImVerzug.total = 1;
        dataHsw.stoerungseinsatzGefahrImVerzug.items.push({ label: form.name || "Projekt", val: 1 });
        dataHsw.mitarbeiterUndGeraete.total = 1;
        dataHsw.mitarbeiterUndGeraete.items.push({ label: form.name || "Projekt", val: 1 });
      }

      if (form.aufmass?.masten) {
        form.aufmass.masten.forEach((m, mastIdx) => {
          // WICHTIG: Hier nutzen wir das Label aus dem Formular statt des Index
          const mastLabel = m.mastLabel || "Mast ?";

          const addMastLvPosition = (targetData, input, entryLabel) => {
            const lvKey = getMastLvPositionKey(input);
            if (!lvKey) return;
            const bucket = targetData.mastLv?.[lvKey];
            if (!bucket) return;
            bucket.total += 1;
            bucket.items.push({ label: entryLabel, val: 1 });
          };

          if (m.aktion === 'Montage') {
            addMastLvPosition(
              dataHsw,
              {
                action: 'Montage',
                foundationType: m.montageTyp,
                mastType: m.mastTypNeu,
                heightValue: m.lichtpunkthoehe
              },
              mastLabel
            );
          } else if (m.aktion === 'Demontage') {
            addMastLvPosition(
              dataHsw,
              {
                action: 'Demontage',
                foundationType: m.demontageTyp,
                mastType: m.mastTypAlt,
                heightValue: m.lichtpunkthoehe
              },
              mastLabel
            );
          } else if (m.aktion === 'Tausch') {
            addMastLvPosition(
              dataHsw,
              {
                action: 'Demontage',
                foundationType: m.tauschDemoTyp,
                mastType: m.mastTypAlt,
                heightValue: m.lphAlt
              },
              `${mastLabel} (Alt)`
            );
            addMastLvPosition(
              dataHsw,
              {
                action: 'Montage',
                foundationType: m.tauschMontageTyp,
                mastType: m.mastTypNeu,
                heightValue: m.lphNeu
              },
              `${mastLabel} (Neu)`
            );
          }

          // --- 1. HSW POSITIONEN ---
          const mastSurfaces = [
            { typ: normalizeSurfaceType(m.oberflaeche || "Grass"), x: m.oberflaecheX, y: m.oberflaecheY },
            ...normalizeExtraSurfaces(m.oberflaechenExtra)
          ];

          mastSurfaces.forEach((entry, idx) => {
            if (normalizeSurfaceType(entry.typ) === "Grass") return;
            const xVal = num(entry.x);
            const yVal = num(entry.y);
            const flaeche = xVal * yVal;
            if (flaeche <= 0) return;

            const name = getSurfaceLabel(entry.typ);
            if (!dataHsw.surfaces[name]) dataHsw.surfaces[name] = { title: `${name} (m²)`, total: 0, items: [] };
            dataHsw.surfaces[name].total += flaeche;
            dataHsw.surfaces[name].items.push({
              label: idx === 0 ? mastLabel : `${mastLabel} (extra)`,
              val: flaeche,
              x: xVal,
              y: yVal,
              area: flaeche
            });
          });

          const sondersachen = [
            { key: 'sondersacheRasenkante', title: 'Rasenkantenstein (Stk)' },
            { key: 'sondersacheBordstein', title: 'Bordstein (Stk)' },
            { key: 'sondersacheRinnenfluss', title: 'Rinnenflussbahn (m²)' }
          ];
          sondersachen.forEach(s => {
            const val = num(m[s.key]);
            if (val > 0) {
              if (!dataHsw.linear[s.key]) dataHsw.linear[s.key] = { title: s.title, total: 0, items: [] };
              dataHsw.linear[s.key].total += val;
              if (s.key === 'sondersacheRinnenfluss') {
                dataHsw.linear[s.key].items.push({
                  label: mastLabel,
                  val,
                  x: num(m.sondersacheRinnenflussX),
                  y: num(m.sondersacheRinnenflussY),
                  area: val
                });
              } else {
                dataHsw.linear[s.key].items.push({ label: mastLabel, val: val });
              }
            }
          });

          const muellerSondersachen = [
            { key: 'sondersacheMuellerRasenkante', title: 'Rasenkantenstein (Stk)' },
            { key: 'sondersacheMuellerBordstein', title: 'Bordstein (m)' },
            { key: 'sondersacheMuellerRinnenfluss', title: 'Rinnenflussbahn (m²)' }
          ];
          muellerSondersachen.forEach(s => {
            const val = num(m[s.key]);
            if (val <= 0) return;
            if (!dataMueller.linear[s.key]) dataMueller.linear[s.key] = { title: s.title, total: 0, items: [] };
            dataMueller.linear[s.key].total += val;
            if (s.key === 'sondersacheMuellerRinnenfluss') {
              dataMueller.linear[s.key].items.push({
                label: mastLabel,
                val,
                x: num(m.sondersacheMuellerRinnenflussX),
                y: num(m.sondersacheMuellerRinnenflussY),
                area: val
              });
            } else {
              dataMueller.linear[s.key].items.push({ label: mastLabel, val });
            }
          });

          if (num(m.handarbeitStd) > 0) {
            dataHsw.handarbeitStd.total += num(m.handarbeitStd);
            dataHsw.handarbeitStd.items.push({ label: mastLabel, val: num(m.handarbeitStd) });
          }

          LK_SIKA_HSW_FIELDS.forEach((field) => {
            const val = num(m[field.key]);
            if (val <= 0) return;
            dataHsw[field.key].total += val;
            dataHsw[field.key].items.push({ label: mastLabel, val });
          });

          // --- 2. MÜLLER POSITIONEN ---
          const ensureMuellerSurfaceCategory = (surfaceType, labelSuffix, detailLabel) => {
            const catGrabenName = getMuellerSurfaceCategoryName(surfaceType, labelSuffix, detailLabel);
            if (!catGrabenName) return null;
            if (!dataMueller.surfaces[catGrabenName]) {
              dataMueller.surfaces[catGrabenName] = { title: `${catGrabenName} (m²)`, total: 0, items: [] };
            }
            return catGrabenName;
          };

          const addMuellerSurface = (surfaceType, xVal, yVal, labelSuffix, detailLabel = "", detailDimensions = null) => {
            const width = num(xVal);
            const height = num(yVal);
            const area = width * height;
            if (area <= 0) return;
            const catGrabenName = ensureMuellerSurfaceCategory(surfaceType, labelSuffix, detailLabel);
            if (!catGrabenName) return;
            dataMueller.surfaces[catGrabenName].total += area;
            dataMueller.surfaces[catGrabenName].items.push({
              label: detailLabel ? `${mastLabel} (${detailLabel})` : mastLabel,
              val: area,
              x: detailDimensions ? num(detailDimensions.x) : width,
              y: detailDimensions ? num(detailDimensions.y) : height,
              area
            });
          };

          const netzanschlussBis1mCount = num(m.netzanschlussBis1m);

          const laengeGrabenAend = num(m.grabenTiefeBreiteTausch);
          const laengeGrabenAbr = num(m.grabenTiefeBreiteDemo);
          const countGrubenAns = num(m.montagegrube);

          // Graben-Oberflächen: je Typ mit eigener zugeordneter Länge (m) statt einer einzigen Oberfläche für den gesamten Graben.
          addMontageGrabenPositionen(m, mastLabel, dataMueller, normalizeGrabenSurfaces(m.grabenOberflaechenAns), addMuellerSurface);
          addKabelverlegenGrabenPosition(
            m,
            mastLabel,
            dataMueller.kabelverlegenAns,
            dataMueller.kabelverlegenErw
          );
          normalizeGrabenSurfaces(m.grabenOberflaechenAend).forEach((entry) => {
            const laenge = num(entry.laenge);
            if (laenge > 0) addMuellerSurface(entry.typ, laenge, 0.5, "(ÄND)", "Graben");
          });
          normalizeGrabenSurfaces(m.grabenOberflaechenAbr).forEach((entry) => {
            const laenge = num(entry.laenge);
            if (laenge > 0) addMuellerSurface(entry.typ, laenge, 0.5, "(ABR)", "Graben");
          });

          // Oberflächen der Montagegrube werden separat erfasst (nicht mehr aus den Montage-Oberflächen übernommen).
          if (countGrubenAns > 0) {
            normalizeExtraSurfaces(m.montagegrubeOberflaechenAns).forEach((entry) => {
              const area = calculateArea(entry.x, entry.y);
              if (area > 0) addMuellerSurface(entry.typ, area, 1, "(ANS)", "Montagegrube", { x: entry.x, y: entry.y });
            });
          }

          const countGrubenAend = num(m.montagegrubeTausch);
          const countGrubenAbr = num(m.montagegrubeDemo);

          if (countGrubenAend > 0) {
            normalizeExtraSurfaces(m.montagegrubeOberflaechenAend).forEach((entry) => {
              const area = calculateArea(entry.x, entry.y);
              if (area > 0) addMuellerSurface(entry.typ, area, 1, "(ÄND)", "Montagegrube", { x: entry.x, y: entry.y });
            });
          }
          if (countGrubenAbr > 0) {
            normalizeExtraSurfaces(m.montagegrubeOberflaechenAbr).forEach((entry) => {
              const area = calculateArea(entry.x, entry.y);
              if (area > 0) addMuellerSurface(entry.typ, area, 1, "(ABR)", "Montagegrube", { x: entry.x, y: entry.y });
            });
          }

          // Bau-Positionen Müller
          if (laengeGrabenAend > 0) { dataMueller.grabenAend.total += laengeGrabenAend; dataMueller.grabenAend.items.push({ label: mastLabel, val: laengeGrabenAend }); }
          if (laengeGrabenAbr > 0) { dataMueller.grabenAbr.total += laengeGrabenAbr; dataMueller.grabenAbr.items.push({ label: mastLabel, val: laengeGrabenAbr }); }
          if (countGrubenAns > 0) { dataMueller.montagegrubeAns.total += countGrubenAns; dataMueller.montagegrubeAns.items.push({ label: mastLabel, val: countGrubenAns }); }
          if (countGrubenAend > 0) { dataMueller.montagegrubeAend.total += countGrubenAend; dataMueller.montagegrubeAend.items.push({ label: mastLabel, val: countGrubenAend }); }
          if (countGrubenAbr > 0) { dataMueller.montagegrubeAbr.total += countGrubenAbr; dataMueller.montagegrubeAbr.items.push({ label: mastLabel, val: countGrubenAbr }); }
          if (num(m.grabenKabelverlegen) > 0) { dataMueller.kabelverlegenAns.total += num(m.grabenKabelverlegen); dataMueller.kabelverlegenAns.items.push({ label: mastLabel, val: num(m.grabenKabelverlegen) }); }
          if (num(m.grabenKabelverlegenTausch) > 0) { dataMueller.kabelverlegenAend.total += num(m.grabenKabelverlegenTausch); dataMueller.kabelverlegenAend.items.push({ label: mastLabel, val: num(m.grabenKabelverlegenTausch) }); }
          if (num(m.grabenKabelverlegenDemo) > 0) { dataMueller.kabelverlegenAbr.total += num(m.grabenKabelverlegenDemo); dataMueller.kabelverlegenAbr.items.push({ label: mastLabel, val: num(m.grabenKabelverlegenDemo) }); }
          if (num(m.bodenraketeAns) > 0) { dataMueller.bodenraketeAns.total += num(m.bodenraketeAns); dataMueller.bodenraketeAns.items.push({ label: mastLabel, val: num(m.bodenraketeAns) }); }
          if (num(m.bodenraketeAend) > 0) { dataMueller.bodenraketeAend.total += num(m.bodenraketeAend); dataMueller.bodenraketeAend.items.push({ label: mastLabel, val: num(m.bodenraketeAend) }); }
          if (num(m.bodenraketeAbr) > 0) { dataMueller.bodenraketeAbr.total += num(m.bodenraketeAbr); dataMueller.bodenraketeAbr.items.push({ label: mastLabel, val: num(m.bodenraketeAbr) }); }
          const netzanschlussAnsTotal = num(m.netzanschlussBis1m);
          if (netzanschlussAnsTotal > 0) {
            dataMueller.netzAns.total += netzanschlussAnsTotal;
            dataMueller.netzAns.items.push({ label: mastLabel, val: netzanschlussAnsTotal });
          }
          const kabelanschlussAnsTotal = num(m.netzanschlussUeber1m);
          if (kabelanschlussAnsTotal > 0) {
            dataMueller.kabelanschlussAns.total += kabelanschlussAnsTotal;
            dataMueller.kabelanschlussAns.items.push({ label: mastLabel, val: kabelanschlussAnsTotal });
          }
          if (num(m.kabelAnAbklemmenAnzahl) > 0) { dataMueller.kabel.total += num(m.kabelAnAbklemmenAnzahl); dataMueller.kabel.items.push({ label: mastLabel, val: num(m.kabelAnAbklemmenAnzahl) }); }
          if (num(m.kabelanschlussAend) > 0) { dataMueller.kabelanschlussAend.total += num(m.kabelanschlussAend); dataMueller.kabelanschlussAend.items.push({ label: mastLabel, val: num(m.kabelanschlussAend) }); }
          if (num(m.netzanschlussDemoAnzahl) > 0) { dataMueller.netzDemo.total += num(m.netzanschlussDemoAnzahl); dataMueller.netzDemo.items.push({ label: mastLabel, val: num(m.netzanschlussDemoAnzahl) }); }
          if (num(m.kabelanschlussAbr) > 0) { dataMueller.kabelanschlussAbr.total += num(m.kabelanschlussAbr); dataMueller.kabelanschlussAbr.items.push({ label: mastLabel, val: num(m.kabelanschlussAbr) }); }
          const muffenMontierenAnsCount = Math.max(
            0,
            num(m.muffenMontierenBis1m) - (Math.max(0, netzanschlussBis1mCount) * 2)
          ) + num(m.muffenMontierenUeber1m);
          if (muffenMontierenAnsCount > 0) {
            dataMueller.muffenMontierenUeber1m.total += muffenMontierenAnsCount;
            dataMueller.muffenMontierenUeber1m.items.push({ label: mastLabel, val: muffenMontierenAnsCount });
          }
          if (num(m.muffenMontierenTausch) > 0) { dataMueller.muffenMontierenTausch.total += num(m.muffenMontierenTausch); dataMueller.muffenMontierenTausch.items.push({ label: mastLabel, val: num(m.muffenMontierenTausch) }); }
          const netzanschlussDemoCount = num(m.netzanschlussDemoAnzahl);
          // Pro Netzanschluss ist entweder 1 Verbindungsmuffe oder 1 Endmuffe inbegriffen
          const anschluesse = Math.max(0, netzanschlussDemoCount);
          const muffenMontierenAbrCount = Math.max(0, num(m.muffenMontierenDemo) - anschluesse);
          if (muffenMontierenAbrCount > 0) {
            dataMueller.muffenMontierenDemo.total += muffenMontierenAbrCount;
            dataMueller.muffenMontierenDemo.items.push({ label: mastLabel, val: muffenMontierenAbrCount });
          }
          if (num(m.muffenDemoMontage) > 0) { dataMueller.muffenDemoMontage.total += num(m.muffenDemoMontage); dataMueller.muffenDemoMontage.items.push({ label: mastLabel, val: num(m.muffenDemoMontage) }); }
          const verbindungGenutzt = Math.min(anschluesse, Math.max(num(m.muffenMontierenDemo), num(m.muffenDemo)));
          const muffenDemoCount = Math.max(0, num(m.muffenDemo) - anschluesse);
          const endmuffenDemoCount = Math.max(0, num(m.endmuffenDemo) - (anschluesse - verbindungGenutzt));
          if (muffenDemoCount > 0) { dataMueller.muffenDemo.total += muffenDemoCount; dataMueller.muffenDemo.items.push({ label: mastLabel, val: muffenDemoCount }); }
          if (num(m.muffenDemoTausch) > 0) { dataMueller.muffenDemoTausch.total += num(m.muffenDemoTausch); dataMueller.muffenDemoTausch.items.push({ label: mastLabel, val: num(m.muffenDemoTausch) }); }
          if (num(m.endmuffenAns) > 0) { dataMueller.endmuffenAns.total += num(m.endmuffenAns); dataMueller.endmuffenAns.items.push({ label: mastLabel, val: num(m.endmuffenAns) }); }
          if (num(m.endmuffenTausch) > 0) { dataMueller.endmuffenAend.total += num(m.endmuffenTausch); dataMueller.endmuffenAend.items.push({ label: mastLabel, val: num(m.endmuffenTausch) }); }
          if (endmuffenDemoCount > 0) { dataMueller.endmuffenAbr.total += endmuffenDemoCount; dataMueller.endmuffenAbr.items.push({ label: mastLabel, val: endmuffenDemoCount }); }
        });
      }

      dataMueller.muffenMontierenErw = muffenErw;

      if (form.aufmass?.allgemein?.transport) {
        const transportAllgemein = num(form.aufmass.allgemein.transport);
        if (transportAllgemein > 0) {
          dataHsw.transport.total += transportAllgemein;
          dataHsw.transport.items.push({ label: "Transport", val: transportAllgemein });
        }
      }

      // RENDER-FUNKTION angepasst auf item.label
      const renderCol = (title, dataObj) => {
        const formatNumber = (value) => {
          const numeric = Number(value) || 0;
          return numeric.toLocaleString('de-DE', { maximumFractionDigits: 2 });
        };

        const formatItemLine = (item, category) => {
          if (
            item &&
            Number.isFinite(item.x) &&
            Number.isFinite(item.y) &&
            Number.isFinite(item.area)
          ) {
            return `${item.label}: ${formatNumber(item.x)}m x ${formatNumber(item.y)}m = ${formatNumber(item.area)}m²`;
          }
          return `${item.label}: ${formatNumber(item?.val)}${category?.unit ? ` ${category.unit}` : ''}`;
        };

        const getCategoryCopyText = (cat) =>
          (cat.items || [])
            .map((item) => {
              if (
                item &&
                Number.isFinite(item.x) &&
                Number.isFinite(item.y) &&
                Number.isFinite(item.area)
              ) {
                return `${item.label}:\t${formatNumber(item.x)}m x ${formatNumber(item.y)}m = ${formatNumber(item.area)}m²`;
              }

              const title = String(cat?.title || '').toLowerCase();
              let unit = cat?.unit || '';
              if (!unit && (title.includes('(stk)') || title.includes('(st)'))) unit = 'St';
              else if (!unit && title.includes('(m)')) unit = 'm';
              else if (!unit && title.includes('(std)')) unit = 'Std';

              const valueText = formatNumber(item?.val);
              return `${item?.label || ''}\t\t${valueText}${unit ? ` ${unit}` : ''}`.trim();
            })
            .join('\n');

        const copyCategory = async (cat) => {
          try {
            await navigator.clipboard.writeText(getCategoryCopyText(cat));
            setToast(`Kopiert: ${cat.title}`);
            scheduleToastDismiss(1500);
          } catch {
            setToast('Kopieren fehlgeschlagen');
            scheduleToastDismiss(2000);
          }
        };

        const list = [
          ...Object.values(dataObj.surfaces),
          ...Object.values(dataObj.linear),
          ...MAST_LV_POSITION_DEFS.flatMap((def) => (dataObj.mastLv?.[def.key]?.total > 0 ? [dataObj.mastLv[def.key]] : [])),
          ...(showAnfahrschadenPositionen && dataObj.stoerungseinsatzGefahrImVerzug.total > 0 ? [dataObj.stoerungseinsatzGefahrImVerzug] : []),
          ...(showAnfahrschadenPositionen && dataObj.mitarbeiterUndGeraete.total > 0 ? [dataObj.mitarbeiterUndGeraete] : []),
          ...(dataObj.grabenAns.total > 0 ? [dataObj.grabenAns] : []),
          ...(dataObj.grabenErw.total > 0 ? [dataObj.grabenErw] : []),
          ...(dataObj.grabenAend.total > 0 ? [dataObj.grabenAend] : []),
          ...(dataObj.grabenAbr.total > 0 ? [dataObj.grabenAbr] : []),
          ...(dataObj.montagegrubeAns.total > 0 ? [dataObj.montagegrubeAns] : []),
          ...(dataObj.montagegrubeAend.total > 0 ? [dataObj.montagegrubeAend] : []),
          ...(dataObj.montagegrubeAbr.total > 0 ? [dataObj.montagegrubeAbr] : []),
          ...(dataObj.kabelverlegenAns.total > 0 ? [dataObj.kabelverlegenAns] : []),
          ...(dataObj.kabelverlegenAend.total > 0 ? [dataObj.kabelverlegenAend] : []),
          ...(dataObj.kabelverlegenAbr.total > 0 ? [dataObj.kabelverlegenAbr] : []),
          ...(dataObj.kabelverlegenErw.total > 0 ? [dataObj.kabelverlegenErw] : []),
          ...(dataObj.bodenraketeAns.total > 0 ? [dataObj.bodenraketeAns] : []),
          ...(dataObj.bodenraketeAend.total > 0 ? [dataObj.bodenraketeAend] : []),
          ...(dataObj.bodenraketeAbr.total > 0 ? [dataObj.bodenraketeAbr] : []),
          ...(dataObj.netzAns.total > 0 ? [dataObj.netzAns] : []),
          ...(dataObj.kabelanschlussAns.total > 0 ? [dataObj.kabelanschlussAns] : []),
          ...(dataObj.kabel.total > 0 ? [dataObj.kabel] : []),
          ...(dataObj.kabelanschlussAend.total > 0 ? [dataObj.kabelanschlussAend] : []),
          ...(dataObj.muffenMontierenUeber1m.total > 0 ? [dataObj.muffenMontierenUeber1m] : []),
          ...(dataObj.muffenMontierenErw.total > 0 ? [dataObj.muffenMontierenErw] : []),
          ...(dataObj.muffenMontierenTausch.total > 0 ? [dataObj.muffenMontierenTausch] : []),
          ...(dataObj.muffenMontierenDemo.total > 0 ? [dataObj.muffenMontierenDemo] : []),
          ...(dataObj.muffenDemoMontage.total > 0 ? [dataObj.muffenDemoMontage] : []),
          ...(dataObj.muffenDemo.total > 0 ? [dataObj.muffenDemo] : []),
          ...(dataObj.muffenDemoTausch.total > 0 ? [dataObj.muffenDemoTausch] : []),
          ...(dataObj.endmuffenAns.total > 0 ? [dataObj.endmuffenAns] : []),
          ...(dataObj.endmuffenAend.total > 0 ? [dataObj.endmuffenAend] : []),
          ...(dataObj.endmuffenAbr.total > 0 ? [dataObj.endmuffenAbr] : []),
          ...(dataObj.handarbeitStd.total > 0 ? [dataObj.handarbeitStd] : []),
          ...(dataObj.netzDemo.total > 0 ? [dataObj.netzDemo] : []),
          ...(dataObj.kabelanschlussAbr.total > 0 ? [dataObj.kabelanschlussAbr] : []),
          ...LK_SIKA_HSW_FIELDS.flatMap((field) => (dataObj[field.key]?.total > 0 ? [dataObj[field.key]] : [])),
          ...(dataObj.transport.total > 0 ? [dataObj.transport] : [])
        ];

        // Gruppierung: ANS, ÄND, ABR, ERW, übrige zuletzt.
        const ABRECHNUNG_ORDER = [
          'Graben ANS (m)', 'Graben ÄND (m)', 'Graben ABR (m)', 'Graben ERW (m)',
          'Montagegrube ANS (Stk)', 'Montagegrube ÄND (Stk)', 'Montagegrube ABR (Stk)',
          'Kabelverlegen ANS (m)', 'Kabelverlegen ÄND (m)', 'Kabelverlegen ABR (m)', 'Kabel verlegen ERW (m)',
          'Boden-rakete für Schutzrohr bis d90 ANS (m)', 'Boden-rakete für Schutzrohr bis d90 ÄND (m)', 'Boden-rakete für Schutzrohr bis d90 ABR (m)',
          'Netzanschluss montieren ANS', 'Kabelanschluss ANS',
          'Kabel An-/Abklemmen (Stk)', 'Kabelanschluss ÄND (Stk)',
          'Muffen montieren ANS (Stk)', 'Muffen montieren ÄND (Stk)', 'Muffen montieren ABR (Stk)', 'Muffen montieren ERW (Stk)',
          'Muffen demontieren ANS (Stk)', 'Muffen demontieren ABR (Stk)', 'Muffen demontieren ÄND (Stk)',
          'Endmuffen ANS (Stk)', 'Endmuffen ÄND (Stk)', 'Endmuffen ABR (Stk)',
          'Netzanschluss demontieren (Stk)', 'Kabelanschluss ABR (Stk)'
        ];
        const normalizeAbrTitle = (t) => String(t || '').replace(/\s+/g, '').toLowerCase();
        const ABRECHNUNG_ORDER_INDEX = new Map(ABRECHNUNG_ORDER.map((t, i) => [normalizeAbrTitle(t), i]));
        const ABRECHNUNG_RANK_OVERRIDES = new Map([
          [normalizeAbrTitle('Kabel An-/Abklemmen (Stk)'), 1],
          [normalizeAbrTitle('Netzanschluss demontieren (Stk)'), 2]
        ]);
        const getAbrechnungGroupRank = (cat) => {
          const raw = String(cat?.title || '');
          const override = ABRECHNUNG_RANK_OVERRIDES.get(normalizeAbrTitle(raw));
          if (override !== undefined) return override;
          const t = raw.toUpperCase();
          if (/(?<![A-ZÄÖÜ])ANS(?![A-ZÄÖÜ])/.test(t)) return 0;
          if (/(?<![A-ZÄÖÜ])ÄND(?![A-ZÄÖÜ])/.test(t)) return 1;
          if (/(?<![A-ZÄÖÜ])ABR(?![A-ZÄÖÜ])/.test(t)) return 2;
          if (/(?<![A-ZÄÖÜ])ERW(?![A-ZÄÖÜ])/.test(t)) return 3;
          return 4;
        };
        const getAbrechnungOrderIndex = (cat) => ABRECHNUNG_ORDER_INDEX.get(normalizeAbrTitle(cat?.title)) ?? 1000;
        list.sort((a, b) => getAbrechnungGroupRank(a) - getAbrechnungGroupRank(b) || getAbrechnungOrderIndex(a) - getAbrechnungOrderIndex(b));
        const hswCategories = title === "HSW" ? orderHswBillingCategories(list) : null;
        const muellerCategories = title === "Müller" ? orderMuellerBillingCategories(list) : null;
        const displayList = hswCategories?.ordered || muellerCategories?.ordered || list;
        const firstRemainingIndex = hswCategories?.mapped.length ?? muellerCategories?.mapped.length;

        return (
          <div className="jsx-style-f3a5b6ec58" >
            <h3 className="abrechnung-col-title">{title}</h3>
            {displayList.map((cat, idx) => {
              const getDisplayGroupRank = (category, index) => {
                if (title === "Müller") {
                  return index < firstRemainingIndex && category.actionIndex >= 0
                    ? category.actionIndex
                    : 4;
                }
                return getAbrechnungGroupRank(category);
              };
              const rank = getDisplayGroupRank(cat, idx);
              const previousRank = idx > 0 ? getDisplayGroupRank(displayList[idx - 1], idx - 1) : null;
              const groupLabels = title === "Müller"
                ? ['ANS', 'ÄND', 'ABR', 'ERW', 'Weitere Positionen']
                : ['ANS', 'ÄND', 'ABR', 'ERW'];
              const showHeader = title === "Müller"
                ? idx < firstRemainingIndex && (idx === 0 || previousRank !== rank)
                : rank < groupLabels.length && (idx === 0 || previousRank !== rank);
              const showDivider = title !== "Müller" && idx > 0 && getAbrechnungGroupRank(displayList[idx - 1]) !== rank;
              return (
              <React.Fragment key={`${title}-${idx}`}>
              {title === "HSW" && idx === firstRemainingIndex && hswCategories.remaining.length > 0 && (
                <div className="jsx-style-6e9d2ca348">Weitere HSW-Abrechnungspositionen ohne LV-Zuordnung</div>
              )}
              {title === "Müller" && idx === firstRemainingIndex && muellerCategories.remaining.length > 0 && (
                <div className="jsx-style-6e9d2ca348">Weitere Abrechnungspositionen außerhalb der Vorlage</div>
              )}
              {showDivider && <hr className="jsx-style-1a04a748b4"  />}
              {showHeader && <div className="jsx-style-6e9d2ca348">{groupLabels[rank]}</div>}
              <details className="jsx-style-5b8f1f2659" >
                <summary className="jsx-style-f50c5171c0" >
                  <span>{cat.title}</span>
                  <span className="jsx-style-360a834936" >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        copyCategory(cat);
                      }}
                      className="jsx-style-4e8ebd0074"
                    >
                      Kopieren
                    </button>
                    <span className="jsx-style-0c096866c7" >{cat.total.toLocaleString(undefined, { maximumFractionDigits: 2 })}{title !== "HSW" && title !== "Müller" && cat.unit ? ` ${cat.unit}` : ''}</span>
                  </span>
                </summary>
                <div className="jsx-style-88ade384ef" >
                  {cat.items?.map((item, i) => (
                    <div
                      key={`${title}-${cat.title}-${i}`}
                      className="jsx-style-ea9e8d6e0a"
                    >
                      {formatItemLine(item, cat)}
                    </div>
                  ))}
                </div>
              </details>
              </React.Fragment>
              );
            })}
            {title === "HSW" && (HSW_UNASSIGNED_POSITIONS.length > 0 || hswCategories.remaining.length > 0) && (
              <div className="jsx-style-f3f46cfc08" style={{ marginTop: '12px' }}>
                {HSW_UNASSIGNED_POSITIONS.length > 0 && (
                  <>
                    <div className="jsx-style-05ffd27a5b">Zur Seite gelegt: LV-Positionen ohne eindeutige Aufmaßzuordnung</div>
                    <ul>
                      {HSW_UNASSIGNED_POSITIONS.map((position) => (
                        <li key={position.id}>{position.id} {position.title} — {position.unit}{position.reason ? ` (${position.reason})` : ""}</li>
                      ))}
                    </ul>
                  </>
                )}
                {hswCategories.remaining.length > 0 && (
                  <>
                    <div className="jsx-style-05ffd27a5b">Bestehende HSW-Felder ohne eindeutige LV-Zuordnung</div>
                    <ul>
                      {hswCategories.remaining.map((category, index) => (
                        <li key={`${category.title}-${index}`}>{category.title}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {title === "Müller" && MUELLER_UNASSIGNED_POSITIONS.length > 0 && (
              <div className="jsx-style-f3f46cfc08" style={{ marginTop: '12px' }}>
                <div className="jsx-style-05ffd27a5b">Zur Seite gelegt: Bildpositionen ohne eindeutige Aufmaßzuordnung</div>
                <div className="jsx-style-dbcaae2c1b">Für diese Positionen gibt es derzeit kein eindeutig passendes Abrechnungsfeld:</div>
                <ul>
                  {MUELLER_UNASSIGNED_POSITIONS.map((position) => (
                    <li key={position.id}>{position.title} — {position.unit}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      };

      const mastNotizen = (form.aufmass?.masten || [])
        .map((m, idx) => {
          const note = String(m?.aufmassNotiz || '').trim();
          if (!note) return null;
          const label = String(m?.mastLabel || `Mast ${idx + 1}`).trim();
          return {
            label: label || `Mast ${idx + 1}`,
            note
          };
        })
        .filter(Boolean);

      const allgemeineInfos = String(form.aufmass?.allgemein?.extraInfos || '').trim();

      return (
        <>
          {(allgemeineInfos || mastNotizen.length > 0) && (
            <div className="jsx-style-edcb52f3a0" >
              <h3 className="jsx-style-05ffd27a5b" >Allgemein</h3>

              {allgemeineInfos && (
                <div className="jsx-style-f3f46cfc08" style={{ marginBottom: mastNotizen.length > 0 ? '8px' : 0 }}>
                  <div className="jsx-style-5e15044e68" >Infos zur Baustelle</div>
                  <div className="jsx-style-dbcaae2c1b" >{allgemeineInfos}</div>
                </div>
              )}

              {mastNotizen.length > 0 && (
                <div className="jsx-style-4b0534ee76" >
                  {mastNotizen.map((entry, idx) => (
                    <div key={`${entry.label}-${idx}`} className="jsx-style-f3f46cfc08" >
                      <div className="jsx-style-5e15044e68" >{entry.label}</div>
                      <div className="jsx-style-dbcaae2c1b" >{entry.note}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="jsx-style-9a547693cf" >
            {renderCol("HSW", dataHsw)}
            {renderCol("Müller", dataMueller)}
          </div>
        </>
      );
    })()}
  </div>
)}

{activeTab === "Protokoll" && (
  <div className="jsx-style-f253a8d9bc" >
    <button
      onClick={exportLog}
      className="jsx-style-adf52b6159"
    >
      📄 Protokoll als .txt exportieren
    </button>

    {displayLog.length === 0 && (
      <div className="jsx-style-af7dd11266" >
        Keine Änderungen vorhanden
      </div>
    )}

    {/* Neueste zuerst; Details sind eingeklappt, damit das Protokoll kompakt bleibt */}
    {displayLog.map((entry, i) => (
      <details key={`${entry.t}-${i}`} className="project-log-entry">
        <summary className="project-log-summary">
          <span className="project-log-meta">
            <span>{formatLogTime(entry)}</span>
            <span className="project-log-user">{entry.u || "System"}</span>
          </span>
          <span className="project-log-title">{summarizeLogEntry(entry)}</span>
        </summary>
        <ul className="project-log-changes">
          {entry.c.map((change, j) => (
            <li key={j}>
              {change.length < 3 ? change[0] : (
                <>
                  <span className="project-log-field">{change[0]}:</span>{" "}
                  <span className="project-log-old">{change[1] === "" ? "–" : change[1]}</span>
                  {" ➔ "}
                  <span className="project-log-new">{change[2] === "" ? "–" : change[2]}</span>
                </>
              )}
            </li>
          ))}
          {entry.m > 0 && <li className="project-log-more">{formatLogMore(entry)}</li>}
        </ul>
      </details>
    ))}
  </div>
)}

              {activeTab === "Dateien" && (
  <>
    {/* Kopfzeile */}
    <div className="jsx-style-fb82bbb003" >
      <h4 className="jsx-style-c45ee5e511" >Projektdateien</h4>
    </div>

    {/* Drag & Drop Zone */}
    {(mode === "create" || canEditTab("Dateien")) && (
    <div className="project-file-upload-controls">
      <label className="project-file-upload-folder">
        Upload-Ordner
        <select value={fileUploadFolderId} onChange={(event) => setFileUploadFolderId(event.target.value)}>
          <option value="">Ohne Ordner</option>
          {visibleFileFolders
            .map((folder) => (
              <option key={folder.id} value={folder.id}>{folder.name}</option>
            ))}
        </select>
      </label>
    <div
  onDragOver={(e) => e.preventDefault()}
  onDrop={async (e) => {
  e.preventDefault();
  const rawFiles = Array.from(e.dataTransfer.files);
  if (rawFiles.length === 0) return;
  if (blockWhenOffline()) return;

  // FALL A: Neues Projekt wird gerade erst erstellt (Lokal speichern)
  if (mode === "create") {
    // Hier brauchen wir noch kein Offline-Sync, da das Projekt noch gar nicht in PB existiert
    try {
      const uploadFiles = markFilesWithFolder(
        markFilesWithSecurityLevel(await compressFilesForUpload(rawFiles))
      );
      setTempFiles(prev => [...prev, ...uploadFiles]);
    } catch (error) {
      console.error("Dateien konnten nicht vorbereitet werden:", error);
      setToast("❌ Dateien konnten nicht vorbereitet werden");
      scheduleToastDismiss(6000);
    }
  }

  // FALL B: Bestehendes Projekt aktualisieren (Online-Versuch + Offline-Rettung)
  else {
    if (!selectedProject?.id) return;

    let uploadToastId = null;
    try {
      const uploadFiles = markFilesWithFolder(
        markFilesWithSecurityLevel(await compressFilesForUpload(rawFiles))
      );
      uploadToastId = pushToast("⏳ Upload läuft...", selectedProject.id, "info", null);
      const updatedRecord = await uploadProjectFiles(selectedProject, uploadFiles);

      // States aktualisieren
      setProjects(prev => prev.map(p => p.id === updatedRecord.id ? updatedRecord : p));
      setOriginalProject(updatedRecord);
      setForm(updatedRecord);
      setSelectedProject(updatedRecord);

      dismissToast(uploadToastId);
      setToast("✅ Datei hinzugefügt");
      scheduleToastDismiss(2500);

    } catch (err) {
      console.error("Upload Fehler:", err);
      if (uploadToastId != null) dismissToast(uploadToastId);
      setToast(err.message === 'Zeitüberschreitung beim Hochladen der Dateien.'
        ? '❌ Upload abgebrochen: Zeitüberschreitung. Bitte erneut versuchen.'
        : err.userMessage ? `❌ ${err.userMessage}`
        : '❌ Upload fehlgeschlagen. Bitte Verbindung prüfen und erneut versuchen.');
      scheduleToastDismiss(6000);
    }
  }
}}
  className="jsx-style-24233cf91c"
>
  Dateien
</div>
    </div>
)}

    {/* Anzeige der Dateien */}
    {(mode === "create" ? tempFiles : getUserVisibleProjectFiles(selectedProject))
      .slice()
      .sort((a, b) => {
        const getFolderPosition = (file) => {
          const folderId = mode === "create" ? file.folderId || "" : getFileFolderId(selectedProject, file);
          const index = visibleFileFolders.findIndex((folder) => folder.id === folderId);
          return index < 0 ? visibleFileFolders.length : index;
        };
        return getFolderPosition(a) - getFolderPosition(b);
      })
      .map((f, i, displayedFiles) => {
  const displayName = mode === "create" ? f.name : f;
  const fileIconType = getProjectFileIconType(displayName);
  const isEditingFileName = projectFileEditingIndex === i;
  const fileSecurityLevel = mode === "create"
    ? Number(f.securityLevel) || fileUploadSecurityLevel
    : getFileSecurityLevel(selectedProject, f);
  const storedFileFolderId = mode === "create" ? f.folderId || "" : getFileFolderId(selectedProject, f);
  const fileFolderId = visibleFileFolders.some((folder) => folder.id === storedFileFolderId)
    ? storedFileFolderId
    : "";
  const previousStoredFolderId = i > 0
    ? (mode === "create" ? displayedFiles[i - 1].folderId || "" : getFileFolderId(selectedProject, displayedFiles[i - 1]))
    : null;
  const previousFolderId = i > 0 && visibleFileFolders.some((folder) => folder.id === previousStoredFolderId)
    ? previousStoredFolderId
    : "";
  const currentFolder = visibleFileFolders.find((folder) => folder.id === fileFolderId);
  const folderKey = fileFolderId || "";
  const isFolderExpanded = fileFolderExpansionOverrides[folderKey] ?? (currentFolder?.defaultExpanded !== false);

  return (
    <React.Fragment key={mode === "create" ? `${f.name}-${f.lastModified}` : f}>
      {fileFolderId !== previousFolderId && (
        <button
          type="button"
          className="project-file-folder-heading"
          aria-expanded={isFolderExpanded}
          onClick={() => setFileFolderExpansionOverrides((previous) => ({
            ...previous,
            [folderKey]: !isFolderExpanded
          }))}
        >
          <span className="project-file-folder-chevron" aria-hidden="true">
            {isFolderExpanded ? "▾" : "▸"}
          </span>
          <span aria-hidden="true">📁</span>
          {currentFolder?.name || "Ohne Ordner"}
        </button>
      )}
    {isFolderExpanded && (
    <div className="project-file-row">
      <div className="project-file-name-area">
        <svg className={`project-file-icon project-file-icon-${fileIconType}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10z" />
          <path d="M13 3v7h7" />
          {fileIconType === "image" && <><circle cx="9" cy="14" r="1.4" /><path d="m7 19 4-4 2.5 2 2.5-3 2 2" /></>}
          {fileIconType === "spreadsheet" && <path d="M8 13h8M8 16h8M11 12v7m3-7v7M7 11h10v9H7z" />}
          {fileIconType === "presentation" && <><path d="M7 12h10v6H7zM12 18v3m-3 0h6" /><path d="m9 16 2-2 2 1 2-2" /></>}
          {fileIconType === "text" && <path d="M8 14h8M8 17h8M8 11h5" />}
          {fileIconType === "pdf" && <><path d="M8 17h2a1.5 1.5 0 0 0 0-3H8v5m5-5h1.2a2.5 2.5 0 0 1 0 5H13z" /><path d="M18 14h-2v5m0-2h1.6" /></>}
          {fileIconType === "archive" && <><path d="M10 11v2m0 2v2m4-6v2m0 2v2M8 20h8v-9H8z" /><path d="M9 7h6v4H9z" /></>}
          {fileIconType === "audio" && <path d="M8 15v-3m3 6V9m3 9v-6m3 3v-2" />}
          {fileIconType === "video" && <><path d="M7 12h10v7H7z" /><path d="m11 14 3 1.5-3 1.5z" /></>}
          {fileIconType === "generic" && <path d="M8 14h8M8 17h8" />}
        </svg>
        {isEditingFileName ? (
          <input
            className="project-file-rename-input"
            type="text"
            value={projectFileNameDraft}
            aria-label={`Neuer Dateiname für ${displayName}`}
            autoFocus
            disabled={projectFileSavingRename}
            onChange={(event) => setProjectFileNameDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                renameProjectFile(displayName, i);
              } else if (event.key === "Escape") {
                setProjectFileEditingIndex(null);
              }
            }}
          />
        ) : (
          <button
            className="project-file-name"
            type="button"
            disabled={mode === "create"}
            onClick={async () => {
              if (mode !== "create") {
                try {
                  const url = await getProjectFileUrl(selectedProject, f);
                  setFileViewer({
                    fileName: f,
                    fileNames: getUserVisibleProjectFiles(selectedProject),
                    projectName: selectedProject.name,
                    projectId: selectedProject.id,
                    url
                  });
                } catch (err) {
                  console.error("Dateivorschau konnte nicht geöffnet werden:", err);
                  setToast("❌ Dateivorschau konnte nicht geöffnet werden");
                  scheduleToastDismiss(2500);
                }
              }
            }}
          >
            <span className="project-file-name-text">{displayName}</span>
          </button>
        )}
        <div className="project-file-security">
          {(mode === "create" || canEditTab("Dateien")) ? (
            <select
              value={fileSecurityLevel}
              aria-label={`Sicherheitsstufe für ${displayName}`}
              title="Sicherheitsstufe der Datei"
              onChange={(event) => {
                const nextLevel = Number(event.target.value);
                if (mode === "create") {
                  markFilesWithSecurityLevel([f], nextLevel);
                  setTempFiles((previous) => [...previous]);
                } else {
                  updateProjectFileSecurityLevel(f, nextLevel);
                }
              }}
            >
              {allowedFileSecurityLevels.map((level) => (
                <option key={level} value={level}>Stufe {level}</option>
              ))}
            </select>
          ) : (
            <span>Stufe {fileSecurityLevel}</span>
          )}
        </div>
        <div className="project-file-folder-picker">
          <select
            value={fileFolderId}
            aria-label={`Ordner für ${displayName}`}
            title="Datei-Ordner"
            disabled={mode !== "create" && !canEditTab("Dateien")}
            onChange={(event) => {
              const nextFolderId = event.target.value;
              if (mode === "create") {
                markFilesWithFolder([f], nextFolderId);
                setTempFiles((previous) => [...previous]);
              } else {
                updateProjectFileFolder(f, nextFolderId);
              }
            }}
          >
            <option value="">Ohne Ordner</option>
            {visibleFileFolders
              .map((folder) => (
                <option key={folder.id} value={folder.id}>{folder.name}</option>
              ))}
          </select>
        </div>
      </div>

  <div className="project-file-actions">
    {isEditingFileName ? (
      <>
        <button
          type="button"
          className="project-file-action project-file-action-save"
          title="Dateinamen speichern"
          aria-label="Dateinamen speichern"
          disabled={projectFileSavingRename}
          onClick={() => renameProjectFile(displayName, i)}
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m5 12 4 4L19 6" />
          </svg>
        </button>
        <button
          type="button"
          className="project-file-action project-file-action-cancel"
          title="Umbenennen abbrechen"
          aria-label="Umbenennen abbrechen"
          disabled={projectFileSavingRename}
          onClick={() => setProjectFileEditingIndex(null)}
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </>
    ) : (
      <>
    {(mode === "create" || canEditTab("Dateien")) && (
    <button
      type="button"
      className="project-file-action"
      title="Dateinamen ändern"
      aria-label={`${displayName} umbenennen`}
      onClick={() => {
        setProjectFileNameDraft(displayName);
        setProjectFileEditingIndex(i);
      }}
    >
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="m14 5 5 5M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z" />
      </svg>
    </button>
    )}
    {mode !== "create" && (
      <>
    <button
      type="button"
      className="project-file-action"
      title="Datei herunterladen"
      aria-label={`${displayName} herunterladen`}
      onClick={() => downloadProjectFile(selectedProject, f)}
    >
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3" />
      </svg>
    </button>
    <button
      type="button"
      className="project-file-action"
      title="Datei in neuem Fenster öffnen"
      aria-label={`${displayName} im Browser öffnen`}
      onClick={() => openProjectFileInBrowser(selectedProject, f)}
    >
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M14 4h6v6m0-6-9 9" />
        <path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" />
      </svg>
    </button>
      </>
    )}
      </>
    )}
  </div>

{/* LÖSCH-KNOPF */}
      {(mode === "create" || canEditTab("Dateien")) && (
      <button
        type="button"
        className="project-file-delete"
        title="Datei löschen"
        aria-label={`${displayName} löschen`}
        disabled={isEditingFileName || projectFileSavingRename}
        onClick={async (e) => {
          e.stopPropagation();

          if (mode === "create") {
            setTempFiles(tempFiles.filter((_, idx) => idx !== i));
          } else {
            if (await requestAppConfirmation(`Datei "${f}" wirklich löschen?`, "Datei löschen?", selectedProject?.id || null)) {
              try {
                // Das Suffix "-" entfernt den Wert f aus dem Array in PocketBase
                const updatedRecord = await pb.collection('projects').update(selectedProject.id, {
                  "files-": [f],
                  fileSecurityLevels: (() => {
                    const levels = parseFileSecurityLevels(selectedProject.fileSecurityLevels);
                    delete levels[f];
                    return levels;
                  })(),
                  fileFolders: (() => {
                    const folders = parseFileFolders(selectedProject.fileFolders);
                    delete folders[f];
                    return folders;
                  })()
                });

                setSelectedProject(updatedRecord);
                loadProjects();

                setToast("Datei gelöscht!");
                scheduleToastDismiss(1500);
              } catch (err) {
                console.error("Fehler beim Löschen:", err);
                showAppMessage("Konnte Datei nicht löschen: " + err.message, "Datei konnte nicht gelöscht werden");
              }
            }
          }
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
        </svg>
      </button>
      )}
    </div>
      )}
    </React.Fragment>
  );
})}
  </>
)}
          </fieldset>
        )}
        </div>
      </div>
    </div>
      <main className="map-view">
        <MapContainer
  center={[51.15, 8.2]}
  zoom={10}
  ref={mapRef}
  className="jsx-style-979f7e6264"
  >
  <TileLayer
    key={isSatellite ? 'sat' : 'osm'}
    className={isSatellite ? 'tiles-satellite' : 'tiles-map'}
    url={isSatellite ? satUrl : osmUrl}
    attribution={isSatellite ? 'Esri Satellite' : 'OpenStreetMap'}
  />

  {/* Der schicke Button oben rechts */}
  <div className="leaflet-top leaflet-right jsx-style-2c636a4e1e" >

    {/* TEIL 1: DER UMSCHALTER */}
    <div className="jsx-style-02c61017de" >
      <button
        onClick={() => setIsSatellite(!isSatellite)}
        className="group relative transition-all active:scale-95 jsx-style-0b02b1c755"

      >
        <img
          src={isSatellite
            ? "https://a.tile.openstreetmap.org/15/17350/11030.png"
            : "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/15/11030/17350"
          }
          alt="Layer Toggle"
          className="jsx-style-6097376665"
        />
        <div className="jsx-style-20ea683b46" >
          {isSatellite ? 'Karte' : 'Satellit'}
        </div>
      </button>
    </div>

    <div className="jsx-style-02c61017de" >
      <button
        onClick={() => (notificationsOpen ? closeNotifications() : setNotificationsOpen(true))}
        title="Benachrichtigungen"
        className="jsx-style-b235082320"
      >
        🔔
        {unreadNotificationCount > 0 && (
          <span className="jsx-style-775fc319f8" >{unreadNotificationCount}</span>
        )}
      </button>
    </div>
  </div>

  {/* Ab hier bleibt alles wie es war */}
  <FitBounds
    projects={filteredProjects}
    enabled={mode === "list"}
    mode={mode}
  />

  <MarkerCluster
    projects={filteredProjects}
    openProject={openProject}
    clusterEnabled={settingsClusterEnabled}
  />

  <MapClickHandler
    mode={mode}
    onPick={setSelectedPosition}
    setAddress={(addr) => setForm(f => ({ ...f, address: addr }))}
  />

  <FlyToPosition position={selectedPosition} />

  {selectedPosition && mode === "create" && (
    <Marker
      position={[selectedPosition.lat, selectedPosition.lng]}
    />
  )}
</MapContainer>
        {notificationsOpen && typeof document !== "undefined" && createPortal(
          <div className="app-dialog-backdrop notification-dialog-backdrop" onClick={closeNotifications}>
            <section
              className="app-dialog notification-dialog"
              role="dialog"
              aria-modal="true"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="notification-dialog-header">
                <h2 className="notification-dialog-title">Benachrichtigungen</h2>
                <button
                  type="button"
                  aria-label="Schließen"
                  title="Schließen"
                  onClick={closeNotifications}
                  className="notification-dialog-close"
                >✕</button>
              </div>
              <div className="notification-dialog-list">
                {visibleNotifications.length === 0 && <p className="notification-dialog-empty">Keine offenen Benachrichtigungen.</p>}
                {visibleNotifications.map((n) => {
                  const unread = true;
                  return (
                    <div key={n.key} className="notification-card">
                      <div className="notification-card-title">
                        {unread && <span className="notification-unread-dot" />}
                        {n.project.name || "Unbenannt"}
                      </div>
                      <div className="notification-card-message">{n.text}</div>
                      <div className="notification-card-actions">
                        {n.newStatus && (
                          <button type="button" className="app-dialog-button app-dialog-button-primary" onClick={() => confirmNotificationStatus(n)}>Bestätigen</button>
                        )}
                        <button type="button" className="app-dialog-button app-dialog-button-secondary" onClick={() => openNotificationProject(n)}>Auftrag öffnen</button>
                        <button type="button" className="app-dialog-button app-dialog-button-secondary" onClick={() => saveNotificationDismissal(n)}>Verwerfen</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>,
          document.body
        )}
        <ReleaseNotesDialog
          userId={isOfflineReadOnly ? null : user?.id}
          historyOpen={changelogOpen}
          onCloseHistory={() => {
            setChangelogOpen(false);
            changelogButtonRef.current?.focus();
          }}
        />
        {appDialog && typeof document !== "undefined" && createPortal(
          <div className="app-dialog-backdrop" onClick={() => closeAppDialog(false)}>
            <section
              className="app-dialog"
              role={appDialog.requiresConfirmation ? "alertdialog" : "dialog"}
              aria-modal="true"
              aria-labelledby="app-dialog-title"
              aria-describedby="app-dialog-message"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="app-dialog-icon" aria-hidden="true">{appDialog.requiresConfirmation ? "?" : "i"}</div>
              <div className="app-dialog-copy">
                <h2 id="app-dialog-title">{appDialog.title}</h2>
                <p id="app-dialog-message">{appDialog.message}</p>
                {dialogRelatedProject && (
                  <button type="button" className="app-dialog-related-link" onClick={openDialogRelatedProject}>
                    Baustelle öffnen: {dialogRelatedProject.name}
                  </button>
                )}
              </div>
              <div className="app-dialog-actions">
                {appDialog.requiresConfirmation && (
                  <button type="button" className="app-dialog-button app-dialog-button-secondary" onClick={() => closeAppDialog(false)}>
                    Abbrechen
                  </button>
                )}
                <button type="button" autoFocus className="app-dialog-button app-dialog-button-primary" onClick={() => closeAppDialog(appDialog.requiresConfirmation)}>
                  {appDialog.requiresConfirmation ? "Bestätigen" : "Verstanden"}
                </button>
              </div>
            </section>
          </div>,
          document.body
        )}
        {toastMessages.length > 0 && (
          <div
            className="app-toast-stack"
            aria-live="polite"
          >
            {toastMessages.map((toastMessage) => {
              const relatedProject = toastMessage.projectId
                ? projects.find((project) => project.id === toastMessage.projectId)
                  || (selectedProject?.id === toastMessage.projectId ? selectedProject : null)
                : null;
              const message = toastMessage.message;
              const tone = toastMessage.variant === "alert" || message.startsWith("⚠️")
                ? "warning"
                : message.startsWith("❌") || /fehler/i.test(message)
                  ? "error"
                  : message.startsWith("✅")
                    ? "success"
                    : "info";
              const icon = tone === "success" ? "✓" : tone === "error" || tone === "warning" ? "!" : "i";
              const displayMessage = message.replace(/^(✅|❌|⚠️|⏳|📡|💾)\s*/, "");
              const canOpenProject = !!relatedProject;
              return (
                <div
                  key={toastMessage.id}
                  className={`app-toast app-toast-${tone}`}
                  role={canOpenProject ? "button" : "status"}
                  tabIndex={canOpenProject ? 0 : undefined}
                  onClick={canOpenProject ? () => openToastRelatedProject(toastMessage, relatedProject) : undefined}
                  onKeyDown={canOpenProject ? (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openToastRelatedProject(toastMessage, relatedProject);
                    }
                  } : undefined}
                  aria-label={canOpenProject ? `${toastMessage.message} Baustelle öffnen: ${relatedProject.name}` : undefined}
                >
                  <span className="app-toast-icon" aria-hidden="true">{icon}</span>
                  <span className="app-toast-content">
                    <span className="app-toast-message">{displayMessage}</span>
                    {relatedProject && (
                      <span className="app-toast-link">
                        ↗ Baustelle öffnen: {relatedProject.name}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <BauzeitenplanModal
        open={bauzeitenplanOpen && can("bauzeitenplan")}
        onClose={() => setBauzeitenplanOpen(false)}
        projectRows={bzpProjectRows}
        crews={isRestrictedUser ? crews.filter((c) => (user?.crews || []).includes(c.id)) : crews}
        scheduleEntries={scheduleEntries}
        readOnly={!can("editBauzeitenplan")}
        onCreateEntry={guardBzp(createScheduleEntry)}
        onUpdateEntry={guardBzp(updateScheduleEntry)}
        onDeleteEntry={guardBzp(deleteScheduleEntry)}
        onCreateFreetextEntry={guardBzp(createFreetextEntry)}
        onOpenProject={(projectId) => {
          const project = projects.find((p) => p.id === projectId);
          if (!project) return;
          setBauzeitenplanOpen(false);
          openProject(project);
        }}
        setToast={setToast}
      />

      <WinterdienstModal
        open={winterdienstOpen && can("winterdienst")}
        onClose={() => setWinterdienstOpen(false)}
        canEdit={can("winterdienst") && can("editWinterdienst")}
        setToast={setToast}
        requestConfirmation={requestAppConfirmation}
      />

      {settingsOpen && (
        <div
          onClick={() => setSettingsOpen(false)}
          className="jsx-style-46d94f4ff4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="jsx-style-81da730164"
          >
            <div className="jsx-style-bd34ad9072" >
              <h3 className="jsx-style-c45ee5e511" >Einstellungen</h3>
              <div className="jsx-style-fe667bdf0f settings-modal-actions" >
                {can("nachkalkulation") && (<>
                <button onClick={exportAnalyticsToExcel} className="jsx-style-3048d33321" >
                  Nachkalkulation Excel Export
                </button>
                <button onClick={openOrdersExportPopup} className="jsx-style-84b41be2cc" >
                  Aufträge Excel Export
                </button>
                </>)}
                <button ref={changelogButtonRef} type="button" onClick={() => setChangelogOpen(true)} className="jsx-style-9b27dfe3fb">
                  Changelog anzeigen
                </button>
                <button onClick={handleLogout} className="jsx-style-a71d2a571f" >
                  Logout
                </button>
                <button onClick={() => setSettingsOpen(false)} className="jsx-style-9b27dfe3fb" >
                  Schließen
                </button>
              </div>

            {downloadFolderPopupOpen && (
            <div className="jsx-style-55d7dc0514"  onClick={() => setDownloadFolderPopupOpen(false)}>
              <section role="dialog" aria-label="Download-Speicherort" onClick={(e) => e.stopPropagation()} className="jsx-style-539193a1c2" >
              <h4 className="jsx-style-e336a73bca" >
                📁 Standard-Speicherort für Downloads
              </h4>
              <p className="jsx-style-dd26800d69" >
                {window.desktopAPI?.setDownloadFolder
                  ? 'Pfad eintragen oder Ordner auswählen. Downloads werden danach ohne Rückfrage in diesen Ordner gespeichert.'
                  : 'Nur in der Desktop-App (Electron) verfügbar. Im normalen Browser entscheidet der Browser über den Speicherort.'}
              </p>
              <div className="jsx-style-f1a39262d6" >
                <input
                  type="text"
                  value={downloadFolder}
                  onChange={(e) => setDownloadFolder(e.target.value)}
                  placeholder={downloadFolderLoading ? 'Wird geladen …' : 'z. B. C:\\Baustellen\\Downloads'}
                  disabled={!window.desktopAPI?.setDownloadFolder}
                  className="mast-input-base jsx-style-4714ac0ab6"

                />
                <button
                  type="button"
                  disabled={!window.desktopAPI?.setDownloadFolder || downloadFolderLoading}
                  onClick={async () => {
                    setDownloadFolderError("");
                    const result = await window.desktopAPI.setDownloadFolder(downloadFolder);
                    if (result?.ok) {
                      setDownloadFolder(result.path);
                      setToast(`Speicherort gespeichert: ${result.path}`);
                    } else {
                      setDownloadFolderError(result?.error || 'Speicherort konnte nicht gespeichert werden.');
                    }
                    scheduleToastDismiss(2500);
                  }}
                  className="jsx-style-adcf1188fb" style={{ opacity: window.desktopAPI?.setDownloadFolder ? 1 : 0.5 }}
                >
                  Speichern
                </button>
                <button
                  type="button"
                  disabled={!window.desktopAPI?.chooseDownloadFolder || downloadFolderLoading}
                  onClick={async () => {
                    setDownloadFolderLoading(true);
                    setDownloadFolderError("");
                    try {
                      const result = await window.desktopAPI.chooseDownloadFolder();
                      if (result?.ok && result.path) setDownloadFolder(result.path);
                    } catch (error) {
                      console.error('Download-Speicherort konnte nicht festgelegt werden:', error);
                      setDownloadFolderError('Download-Speicherort konnte nicht festgelegt werden.');
                    } finally {
                      setDownloadFolderLoading(false);
                    }
                  }}
                  className="jsx-style-7f837ca8a0" style={{ opacity: window.desktopAPI?.chooseDownloadFolder ? 1 : 0.5 }}
                >
                  Ordner auswählen
                </button>
              </div>
              {downloadFolderError && <div role="alert" className="jsx-style-18702edca3" >{downloadFolderError}</div>}
              <div className="jsx-style-d802746af3" >
                <button type="button" onClick={() => setDownloadFolderPopupOpen(false)} className="jsx-style-9b27dfe3fb" >Schließen</button>
              </div>
              </section>
            </div>
            )}
            </div>

            <div role="tablist" aria-label="Einstellungen" className="jsx-style-da7f997872" >
              {["Nachkalkulation", "Einstellungen", "Admin"].filter((tab) => (
                tab === "Nachkalkulation" ? can("nachkalkulation")
                  : tab === "Admin" ? can("manageUsers") || can("editBauzeitenplan")
                    : true
              )).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={settingsModalTab === tab}
                  onClick={() => setSettingsModalTab(tab)}
                  className="jsx-style-ba3444158d" style={{ background: settingsModalTab === tab ? '#0284c7' : '#1e293b', borderBottom: settingsModalTab === tab ? '1px solid #0284c7' : '1px solid #334155' }}
                >
                  {tab}
                </button>
              ))}
            </div>

            {settingsModalTab === "Einstellungen" && (
              <div>
                <div className="jsx-style-02f7dd128a" >
                  {[
                    {
                      key: 'file-security',
                      label: 'Standard-Sicherheitsstufe neuer Dateien',
                      control: (
                        <select
                          value={fileUploadSecurityLevel}
                          onChange={(event) => saveFileUploadSecurityLevel(event.target.value)}
                          aria-label="Standard-Sicherheitsstufe neuer Dateien"
                          className="mast-input-base jsx-style-0d6637f74a"

                        >
                          {allowedFileSecurityLevels.map((level) => (
                            <option key={level} value={level}>Stufe {level}</option>
                          ))}
                        </select>
                      )
                    },
                    {
                      key: 'file-folder',
                      label: 'Standard-Ordner für Uploads',
                      control: (
                        <select
                          value={effectiveDefaultFileFolderId}
                          onChange={(event) => saveDefaultFileFolder(event.target.value)}
                          aria-label="Standard-Ordner für Uploads"
                          data-tooltip="Dieser Ordner ist beim Hochladen neuer Dateien vorausgewählt."
                          className="mast-input-base jsx-style-0d6637f74a"
                        >
                          <option value="">Ohne Ordner</option>
                          {visibleFileFolders.map((folder) => (
                            <option key={folder.id} value={folder.id}>{folder.name}</option>
                          ))}
                        </select>
                      )
                    },
                    {
                      key: 'download-folder',
                      label: 'Download-Speicherort',
                      control: (
                        <div className="jsx-style-7c1c09f37d" >
                          <span title={downloadFolder || undefined} className="jsx-style-a8f63338ee" >
                            {downloadFolder || (window.desktopAPI?.getDownloadFolder ? 'Standardordner' : 'Vom Browser verwaltet')}
                          </span>
                          <button
                            type="button"
                            title="Download-Speicherort"
                            onClick={() => setDownloadFolderPopupOpen(true)}
                            className="jsx-style-a3ba9936d4"
                          >
                            Ändern
                          </button>
                        </div>
                      )
                    },
                    ...(canUseOfflineMode() ? [{
                      key: 'offline-statuses',
                      label: 'Offline speichern',
                      control: (
                        <div className="settings-offline-statuses">
                        <MultiSelect
                          options={STATUS_ORDER.map((status) => ({ id: status, label: status }))}
                          selected={offlineStatuses}
                          placeholder="Status für den Offline-Speicher"
                          summary={(ids) => ids.length === STATUS_ORDER.length ? "Alle Status" : `${ids.length} von ${STATUS_ORDER.length} Status`}
                          onChange={(id, checked) => {
                            const next = checked ? [...offlineStatuses, id] : offlineStatuses.filter((status) => status !== id);
                            if (next.length === 0) return;
                            setOfflineStatuses(STATUS_ORDER.filter((status) => next.includes(status)));
                          }}
                        />
                        </div>
                      )
                    }, {
                      key: 'offline-storage',
                      label: 'Offline-Speicher',
                      control: (
                        <div className="settings-offline-storage">
                          <label className="settings-reminder-days">
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              step={50}
                              inputMode="numeric"
                              aria-label="Offline-Speicher für Dateien in MB (0 = keine Dateien offline)"
                              title="0 = keine Dateien offline; Baustellendaten bleiben gespeichert"
                              value={offlineStorageInput}
                              onChange={(event) => setOfflineStorageInput(event.target.value)}
                              onBlur={commitOfflineStorageInput}
                              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                              className="mast-input-base"
                            />
                            <span>MB</span>
                          </label>
                          <span className="settings-offline-storage-status" aria-live="polite">{offlineStorageStatus}</span>
                          {offlineSaveFailed && (
                            <span role="alert" className="settings-offline-storage-warning">
                              Der Browser erlaubt kein Speichern für diese Seite. Bitte in den Website-Einstellungen das Speichern von Daten erlauben, sonst funktioniert der Offline-Modus nicht.
                            </span>
                          )}
                        </div>
                      )
                    }] : []),
                    {
                      key: 'darkmode',
                      label: 'Dark Mode',
                      control: (
                        <button
                          type="button"
                          role="switch"
                          aria-label="Dark Mode"
                          aria-checked={darkMode}
                          onClick={() => setDarkMode((previous) => !previous)}
                          className="jsx-style-4c888108fb" style={{ backgroundColor: darkMode ? '#0284c7' : '#1e293b' }}
                        >
                          {darkMode ? '🌙 An' : '☀️ Aus'}
                        </button>
                      )
                    },
                    {
                      key: 'tooltips',
                      label: 'Tooltips',
                      control: (
                        <button
                          type="button"
                          role="switch"
                          aria-label="Tooltips"
                          aria-checked={tooltipsEnabled}
                          onClick={() => setTooltipsEnabled((previous) => !previous)}
                          className="jsx-style-4c888108fb" style={{ backgroundColor: tooltipsEnabled ? '#0284c7' : '#1e293b' }}
                        >
                          {tooltipsEnabled ? '💬 An' : '💬 Aus'}
                        </button>
                      )
                    },
                    {
                      key: 'proforma-reminder',
                      label: 'Proforma-Erinnerung',
                      control: (
                        <div className="settings-reminder-controls">
                          <label className="settings-reminder-days">
                            <span>Tage</span>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              aria-label="Proforma-Erinnerung (Tage)"
                              value={proformaReminderDays}
                              onChange={(event) => {
                                const val = Number(event.target.value);
                                setProformaReminderDays(Number.isFinite(val) && val > 0 ? Math.round(val) : 1);
                              }}
                              className="mast-input-base"
                            />
                          </label>
                          <button
                            type="button"
                            role="switch"
                            aria-label="Proforma-Erinnerung"
                            aria-checked={proformaReminderEnabled}
                            disabled={settingsSyncReadyFor !== user?.id}
                            onClick={() => setProformaReminderEnabled((previous) => !previous)}
                            className="jsx-style-4c888108fb" style={{ backgroundColor: proformaReminderEnabled ? '#0284c7' : '#1e293b' }}
                          >
                            {proformaReminderEnabled ? 'An' : 'Aus'}
                          </button>
                        </div>
                      )
                    },
                    {
                      key: 'status-reminder',
                      label: 'Status-Erinnerungen',
                      control: (
                        <button
                          type="button"
                          role="switch"
                          aria-label="Status-Erinnerungen"
                          aria-checked={statusReminderEnabled}
                          disabled={settingsSyncReadyFor !== user?.id}
                          onClick={() => setStatusReminderEnabled((previous) => !previous)}
                          className="jsx-style-4c888108fb" style={{ backgroundColor: statusReminderEnabled ? '#0284c7' : '#1e293b' }}
                        >
                          {statusReminderEnabled ? 'An' : 'Aus'}
                        </button>
                      )
                    }
                  ].map((row, index) => (
                    <div
                      key={row.key}
                      className="jsx-style-dffe7c4b2b" style={{ borderTop: index === 0 ? 'none' : '1px solid #334155' }}
                    >
                      <span className="jsx-style-f61f4b2d9b" >{row.label}</span>
                      {row.control}
                    </div>
                  ))}
                  {settingsSyncError && (
                    <div role="alert" className="jsx-style-386a1d4df7" style={{ color: '#991b1b', background: '#fee2e2' }}>
                      {settingsSyncError}
                    </div>
                  )}
                  {passwordChangeNotice && (
                    <div role="alert" className="jsx-style-386a1d4df7" style={{ color: passwordChangeNotice.type === "success" ? '#166534' : '#991b1b', background: passwordChangeNotice.type === "success" ? '#dcfce7' : '#fee2e2' }}>
                      {passwordChangeNotice.text}
                    </div>
                  )}
                  <form onSubmit={handlePasswordChange} className="jsx-style-f82c80a1a7" >
                    {[
                      { label: 'Aktuelles Passwort', value: currentPassword, setValue: setCurrentPassword, autoComplete: 'current-password', minLength: undefined },
                      { label: 'Neues Passwort', value: newPassword, setValue: setNewPassword, autoComplete: 'new-password', minLength: 8 },
                      { label: 'Neues Passwort wiederholen', value: newPasswordConfirm, setValue: setNewPasswordConfirm, autoComplete: 'new-password', minLength: 8 }
                    ].map((field) => (
                      <label key={field.label} className="jsx-style-e76f1f8a76" >
                        <span className="jsx-style-f61f4b2d9b" >{field.label}</span>
                        <input
                          type="password"
                          autoComplete={field.autoComplete}
                          aria-label={field.label}
                          value={field.value}
                          onChange={(event) => field.setValue(event.target.value)}
                          className="mast-input-base jsx-style-0aacc11018"

                          minLength={field.minLength}
                          required
                        />
                      </label>
                    ))}
                    <button type="submit" className="jsx-style-bd3b83403d" >
                      Passwort ändern
                    </button>
                  </form>
                </div>
            <div className="jsx-style-5cfef8f4ed" >
              <div>
                <label className="jsx-style-fba9fd3e71" >Typ-Filter</label>
                <select value={settingsTypeFilter} onChange={(e) => setSettingsTypeFilter(e.target.value)} className="mast-input-base jsx-style-f104274ab5" >
                  {analyticsTypeOptions.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Sortierung</label>
                <select value={settingsSortBy} onChange={(e) => setSettingsSortBy(e.target.value)} className="mast-input-base jsx-style-f104274ab5" >
                  <option value="date-desc">Proforma / erstellt: neueste zuerst</option>
                  <option value="date-asc">Proforma / erstellt: älteste zuerst</option>
                  <option value="hourly-desc">Stundenlohn (hoch zuerst)</option>
                  <option value="hourly-asc">Stundenlohn (niedrig zuerst)</option>
                </select>
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Von Proforma / Erstellung</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="dd.mm.yyyy"
                  value={normalizeDateValue(settingsDateFrom)}
                  onChange={(e) => setSettingsDateFrom(e.target.value)}
                  onBlur={(e) => setSettingsDateFrom(normalizeDateValue(e.target.value))}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Bis Proforma / Erstellung</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="dd.mm.yyyy"
                  value={normalizeDateValue(settingsDateTo)}
                  onChange={(e) => setSettingsDateTo(e.target.value)}
                  onBlur={(e) => setSettingsDateTo(normalizeDateValue(e.target.value))}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Firma Lat</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="z. B. 51.3515"
                  value={settingsCompanyLat}
                  onChange={(e) => setSettingsCompanyLat(e.target.value)}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Firma Lng</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="z. B. 8.2839"
                  value={settingsCompanyLng}
                  onChange={(e) => setSettingsCompanyLng(e.target.value)}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Heatmap Radius</label>
                <input
                  type="number"
                  min={18}
                  max={180}
                  step={1}
                  value={settingsHeatRadius}
                  onChange={(e) => {
                    const nextValue = Number(e.target.value);
                    if (!Number.isFinite(nextValue)) return;
                    setSettingsHeatRadius(Math.min(180, Math.max(18, Math.round(nextValue))));
                  }}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Heatmap Blur</label>
                <input
                  type="number"
                  min={10}
                  max={60}
                  step={1}
                  value={settingsHeatBlur}
                  onChange={(e) => {
                    const nextValue = Number(e.target.value);
                    if (!Number.isFinite(nextValue)) return;
                    setSettingsHeatBlur(Math.min(60, Math.max(10, Math.round(nextValue))));
                  }}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
            </div>

              </div>
            )}

            {fileFolderPopupOpen && hasAdminRole && !isOfflineReadOnly && createPortal(
              <div
                className="settings-file-folder-overlay"
                role="presentation"
                onClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) setFileFolderPopupOpen(false);
                }}
              >
                <section
                  className="settings-file-folder-dialog"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="settings-file-folder-title"
                  onMouseDown={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      setFileFolderPopupOpen(false);
                    }
                  }}
                >
                  <div className="settings-file-folder-dialog-header">
                    <div>
                      <h2 id="settings-file-folder-title">Dateiordner verwalten</h2>
                      <p>Ordner und ihre Berechtigung können ausschließlich von Admins verwaltet werden.</p>
                    </div>
                    <button
                      type="button"
                      className="settings-file-folder-dialog-close"
                      aria-label="Dateiordner schließen"
                      onClick={() => setFileFolderPopupOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <section className="settings-file-folders">
                    <form className="settings-file-folder-create" onSubmit={createFileFolder}>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        autoFocus
                        value={newFileFolderName}
                        onChange={(event) => setNewFileFolderName(event.target.value)}
                        placeholder="Name des Ordners"
                      />
                      <select
                        value={newFileFolderLevel}
                        onChange={(event) => setNewFileFolderLevel(Number(event.target.value))}
                        aria-label="Sicherheitsstufe des neuen Ordners"
                      >
                        {allowedFileSecurityLevels.map((level) => (
                          <option key={level} value={level}>Stufe {level}</option>
                        ))}
                      </select>
                      <button type="submit">Ordner anlegen</button>
                    </form>
                    <div className="settings-file-folder-list">
                      {fileFolders.map((folder) => (
                        <div className="settings-file-folder-row" key={folder.id}>
                          <span aria-hidden="true">📁</span>
                          <input
                            type="text"
                            value={folder.name}
                            aria-label={`Name des Ordners ${folder.name}`}
                            onChange={(event) => setFileFolders((previous) => previous.map((item) =>
                              item.id === folder.id ? { ...item, name: event.target.value } : item
                            ))}
                            onBlur={(event) => {
                              const name = event.target.value.trim();
                              if (name) updateFileFolder(folder, { name });
                            }}
                          />
                          <select
                            value={Number(folder.securityLevel) || 1}
                            aria-label={`Berechtigung für ${folder.name}`}
                            onChange={(event) => updateFileFolder(folder, { securityLevel: Number(event.target.value) })}
                          >
                            {allowedFileSecurityLevels.map((level) => (
                              <option key={level} value={level}>Stufe {level}</option>
                            ))}
                          </select>
                          <select
                            value={folder.defaultExpanded === false ? "false" : "true"}
                            aria-label={`Standardzustand des Ordners ${folder.name}`}
                            onChange={(event) => updateFileFolder(folder, { defaultExpanded: event.target.value === "true" })}
                          >
                            <option value="true">Aufgeklappt</option>
                            <option value="false">Eingeklappt</option>
                          </select>
                          <button
                            type="button"
                            className="settings-file-folder-delete"
                            aria-label={`Ordner ${folder.name} löschen`}
                            data-tooltip={`Löscht den Ordner „${folder.name}“; enthaltene Dateien bleiben unter „Ohne Ordner“ erhalten.`}
                            onClick={() => deleteFileFolder(folder)}
                          >
                            <span aria-hidden="true">×</span>
                          </button>
                        </div>
                      ))}
                      {fileFolders.length === 0 && (
                        <div className="settings-file-folder-empty">Noch keine Dateiordner angelegt.</div>
                      )}
                    </div>
                  </section>
                </section>
              </div>,
              document.body
            )}

            {settingsModalTab === "Admin" && (can("manageUsers") || can("editBauzeitenplan")) && (
              can("manageUsers")
                ? (
                  <UserAdminPanel
                    currentUserId={user?.id}
                    rolePerms={rolePerms}
                    onPermsChanged={loadRolePerms}
                    crews={crews}
                    canManageCrews={can("editBauzeitenplan")}
                    onCreateCrew={guardBzp(addCrew)}
                    onDeleteCrew={guardBzp(deleteCrew)}
                    onReorderCrews={guardBzp(reorderCrews)}
                    canManageFileFolders={hasAdminRole && !isOfflineReadOnly}
                    onManageFileFolders={() => {
                      setNewFileFolderName("");
                      setFileFolderPopupOpen(true);
                    }}
                    extraActions={hasAdminRole ? <MastZielButton readOnly={isOfflineReadOnly} /> : null}
                  />
                )
                : (
                  <div className="user-admin-panel">
                    <h3 className="admin-section-title">Truppen</h3>
                    <div className="admin-create-trigger-row">
                      <CrewManagementButton
                        crews={crews}
                        onCreateCrew={guardBzp(addCrew)}
                        onDeleteCrew={guardBzp(deleteCrew)}
                        onReorderCrews={guardBzp(reorderCrews)}
                      />
                    </div>
                  </div>
                )
            )}

            {settingsModalTab === "Nachkalkulation" && can("nachkalkulation") && (
              <div>
            <div className="jsx-style-5cfef8f4ed" >
              <div>
                <label className="jsx-style-fba9fd3e71" >Typ-Filter</label>
                <div className="jsx-style-980fcfa42c" >
                  <MultiSelect
                    single
                    options={analyticsTypeOptions.map((type) => ({ id: type, label: type }))}
                    selected={[settingsTypeFilter]}
                    placeholder="Typ auswählen"
                    summary={(ids) => ids[0]}
                    onChange={(id) => setSettingsTypeFilter(id)}
                  />
                </div>
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Von Proforma / Erstellung</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="dd.mm.yyyy"
                  value={normalizeDateValue(settingsDateFrom)}
                  onChange={(e) => setSettingsDateFrom(e.target.value)}
                  onBlur={(e) => setSettingsDateFrom(normalizeDateValue(e.target.value))}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
              <div>
                <label className="jsx-style-fba9fd3e71" >Bis Proforma / Erstellung</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="dd.mm.yyyy"
                  value={normalizeDateValue(settingsDateTo)}
                  onChange={(e) => setSettingsDateTo(e.target.value)}
                  onBlur={(e) => setSettingsDateTo(normalizeDateValue(e.target.value))}
                  className="mast-input-base jsx-style-f104274ab5"

                />
              </div>
            </div>

            <div className="jsx-style-b6edb8d648" >
              <div className="jsx-style-79b4bc9626" >
                <div className="jsx-style-24206981e1" >Gewichteter Stundenlohn (Filter)</div>
                <strong className="jsx-style-f61f4b2d9b" style={{ color: getProfitabilityColor(overviewAverageRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}>{overviewAverageRate.toFixed(2)} EUR/h</strong>
              </div>
              <div className="jsx-style-79b4bc9626" >
                <div className="jsx-style-24206981e1" >&ge; {NORMAL_HOURLY_RATE.toFixed(1)} EUR/h (Gut+)</div>
                <strong className="jsx-style-8ab27a1bf9" >{overviewProfitabelCount} / {analyticsRows.length}</strong>
              </div>
              <div className="jsx-style-79b4bc9626" >
                <div className="jsx-style-24206981e1" >&ge; {VERY_GOOD_HOURLY_RATE.toFixed(1)} EUR/h (Sehr gut)</div>
                <strong className="jsx-style-bc3ce14d5a" >{overviewVeryGoodCount}</strong>
              </div>
              <div className="jsx-style-79b4bc9626" >
                <div className="jsx-style-24206981e1" >{'<'} {MIN_HOURLY_RATE.toFixed(0)} EUR/h</div>
                <strong className="jsx-style-131f507b81" >{analyticsRows.filter((item) => item.hourlyRate < MIN_HOURLY_RATE).length}</strong>
              </div>
              <div className="jsx-style-79b4bc9626" >
                <div className="jsx-style-24206981e1" >Masten Montage (Zeitraum)</div>
                <strong className="jsx-style-bc3ce14d5a" >{totalMontageCount}</strong>
              </div>
              <div className="jsx-style-79b4bc9626" >
                <div className="jsx-style-24206981e1" >Masten Demontage (Zeitraum)</div>
                <strong className="jsx-style-131f507b81" >{totalDemontageCount}</strong>
              </div>
            </div>

            <div className="jsx-style-8b50789aa2" >
              {[
                { id: 'timeline', label: 'Verlauf' },
                { id: 'city', label: 'Städte' },
                { id: 'type', label: 'Auftragstypen' },
                { id: 'geo-heatmap', label: 'Heatmap Karte' },
                { id: 'distribution', label: 'Rentabilität' },
                { id: 'monthly', label: 'Monatliche Stunden' },
                { id: 'monthly-difference', label: 'Monatliche Differenzen' },
                { id: 'yearly-difference', label: 'Jahresübersicht' },
                { id: 'mast-ziel', label: 'Masten-Ziel' }
              ].map((chart) => (
                <button
                  key={chart.id}
                  onClick={() => setSettingsChartView(chart.id)}
                  className="jsx-style-b830914ba5" style={{ background: settingsChartView === chart.id ? '#0284c7' : '#1e293b' }}
                >
                  {chart.label}
                </button>
              ))}
            </div>

            <div className="jsx-style-14810ebe41" >
              {settingsChartView === 'timeline' && (
                <>
                  <h4 className="jsx-style-e919a4a93f" >Stundenlohn-Verlauf nach Monat</h4>
                  {timelineData.length > 0 ? (
                    <div className="jsx-style-6f7342715d" >
                      {timelineData.map((item) => (
                        <div
                          key={item.key}
                          className="jsx-style-56989e3717"
                          title="Details anzeigen"
                          onClick={() => {
                            const detailRows = analyticsRows.filter((row) => row.reportingDate && row.reportingDate.startsWith(item.key));
                            openChartDetail(
                              `Verlauf ${item.key} (${detailRows.length})`,
                              detailRows,
                              getChartDetailDateRange(item.key, 'month')
                            );
                          }}
                        >
                          <div className="jsx-style-8f8b875028" >{item.avgRate.toFixed(1)}</div>
                          <div className="jsx-style-bac7519815" style={{ height: `${Math.max(8, (item.avgRate / timelineMax) * 170)}px`, background: getProfitabilityColor(item.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }} />
                          <div className="jsx-style-e5ff04c028" >{item.key.slice(2)}</div>
                        </div>
                      ))}
                    </div>
                  ) : <div className="jsx-style-26123368f0" >Keine Verlaufsdaten im aktuellen Filter.</div>}
                </>
              )}

              {settingsChartView === 'city' && (
                <>
                  <h4 className="jsx-style-e919a4a93f" >Stundenlohn nach Stadt</h4>
                  <div className="jsx-style-987bf308d7" >
                    {cityData.map((item) => (
                      <div
                        key={item.city}
                        className="jsx-style-42d14a9048"
                        title="Details anzeigen"
                        onClick={() => {
                          const detailRows = analyticsRows.filter((row) => row.city === item.city);
                          openChartDetail(`Stadt ${item.city} (${detailRows.length})`, detailRows);
                        }}
                      >
                        <span>{item.city}</span>
                        <div className="jsx-style-0723c8c53a" >
                          <div className="jsx-style-4a3fa853cd" style={{ width: `${Math.min(100, (item.avgRate / cityMax) * 100)}%`, background: getProfitabilityColor(item.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }} />
                        </div>
                        <span className="jsx-style-076bc5d23f" style={{ color: getProfitabilityColor(item.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}>{item.avgRate.toFixed(2)} EUR/h ({item.count})</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {settingsChartView === 'type' && (
                <>
                  <h4 className="jsx-style-e919a4a93f" >Stundenlohn nach Auftragstyp</h4>
                  <div className="jsx-style-987bf308d7" >
                    {typeData.map((item) => (
                      <div
                        key={item.type}
                        className="jsx-style-8f51d9a60f"
                        title="Details anzeigen"
                        onClick={() => {
                          const detailRows = analyticsRowsByTypeChart.filter((row) => row.type === item.type);
                          openChartDetail(`Typ ${item.type} (${detailRows.length})`, detailRows);
                        }}
                      >
                        <span className="jsx-style-e0c2b281ed" >{item.type}</span>
                        <div className="jsx-style-0723c8c53a" >
                          <div className="jsx-style-4a3fa853cd" style={{ width: `${Math.min(100, (item.avgRate / typeMax) * 100)}%`, background: getProfitabilityColor(item.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }} />
                        </div>
                        <span className="jsx-style-076bc5d23f" style={{ color: getProfitabilityColor(item.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}>{item.avgRate.toFixed(2)} EUR/h ({item.count})</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {settingsChartView === 'geo-heatmap' && (
                <>
                  <h4 className="jsx-style-e919a4a93f" >Karten-Heatmap: Stundenlohn und Entfernung zur Firma</h4>

                                    <div className="jsx-style-7eafbb508a" >
                                      <div>
                                        <label className="jsx-style-fba9fd3e71" >Darstellung</label>
                                        <select
                                          value={settingsGeoOverlayMode}
                                          onChange={(e) => setSettingsGeoOverlayMode(e.target.value)}
                                          className="mast-input-base jsx-style-63021c9c5a"

                                        >
                                          <option value="heat">Wärmewolke</option>
                                          <option value="raster">Raster</option>
                                          <option value="points">Punkte</option>
                                        </select>
                                      </div>
                                      {settingsGeoOverlayMode === 'raster' && (
                                        <div>
                                          <label className="jsx-style-fba9fd3e71" >Rastergröße (km)</label>
                                          <input
                                            type="number"
                                            min={0.1}
                                            max={25}
                                            step={0.1}
                                            value={settingsGeoCellSizeKm}
                                            onChange={(e) => {
                                              const nextValue = Number(e.target.value);
                                              if (!Number.isFinite(nextValue)) return;
                                              setSettingsGeoCellSizeKm(Math.min(25, Math.max(0.1, Number(nextValue.toFixed(1)))));
                                            }}
                                            className="mast-input-base jsx-style-64dd5645d6"

                                          />
                                        </div>
                                      )}
                                    </div>

                  {!hasCompanyCoordinates && (
                    <div className="jsx-style-deeae3f2e2" >
                      Bitte gültige Firmen-Koordinaten (Lat/Lng) eintragen, damit die Distanzanalyse berechnet werden kann.
                    </div>
                  )}

                  <div className="jsx-style-9cc04acdfc" >
                    <MapContainer
                      key={geoMapBoundsKey}
                      center={geoMapCenter}
                      zoom={10}
                      className="jsx-style-1201570a99"
                      scrollWheelZoom={true}
                    >
                      <TileLayer
                        url={osmUrl}
                        attribution="OpenStreetMap"
                      />

                      <SettingsMapStabilizer
                        watchKey={`${geoMapBoundsKey}|${settingsGeoOverlayMode}`}
                        points={heatmapGeoPoints}
                        companyLat={settingsCompanyLatNum}
                        companyLng={settingsCompanyLngNum}
                      />

                      {settingsGeoOverlayMode === 'heat' && (
                        <SettingsHeatmapLayer
                          points={heatmapGeoPoints}
                          radius={settingsHeatRadius}
                          blur={settingsHeatBlur}
                        />
                      )}

                      {hasCompanyCoordinates && (
                        <Marker position={[settingsCompanyLatNum, settingsCompanyLngNum]}>
                          <Popup>
                            Firma<br />
                            Lat: {settingsCompanyLatNum.toFixed(5)}<br />
                            Lng: {settingsCompanyLngNum.toFixed(5)}
                          </Popup>
                        </Marker>
                      )}

                      {(settingsGeoOverlayMode === 'heat' || settingsGeoOverlayMode === 'points') && heatmapGeoPoints.map((point) => {
                        const isHeatMode = settingsGeoOverlayMode === 'heat';
                        return (
                        <CircleMarker
                          key={point.id}
                          center={[point.lat, point.lng]}
                          radius={isHeatMode ? 3 : 5}
                          pathOptions={{
                            color: isHeatMode ? 'rgba(15,23,42,0.28)' : '#0f172a',
                            weight: 1,
                            fillColor: getProfitabilityColor(point.hourlyRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10),
                            fillOpacity: isHeatMode ? 0.16 : 0.95
                          }}
                          eventHandlers={{
                            click: () => openChartDetail(`Geo ${point.name}`, [point.baseRow])
                          }}
                        >
                          <Popup>
                            <strong>{point.name}</strong><br />
                            Typ: {point.type}<br />
                            Stadt: {point.city}<br />
                            Stundenlohn: {point.hourlyRate.toFixed(2)} EUR/h<br />
                            {Number.isFinite(point.distanceKm) ? `Entfernung: ${point.distanceKm.toFixed(2)} km` : 'Entfernung: -'}
                          </Popup>
                        </CircleMarker>
                        );
                      })}

                      {settingsGeoOverlayMode === 'raster' && geoRasterCells.map((cell) => {
                        const fillOpacity = Math.min(0.92, 0.24 + (cell.count / geoRasterCellMaxCount) * 0.68);
                        const fillColor = getProfitabilityColor(cell.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10);

                        return (
                          <Rectangle
                            key={cell.key}
                            bounds={cell.bounds}
                            pathOptions={{
                              color: '#111827',
                              weight: 0.6,
                              fillColor,
                              fillOpacity
                            }}
                            eventHandlers={{
                              click: () => openChartDetail(`Rasterzelle (${cell.count})`, cell.rows)
                            }}
                          >
                            <Popup>
                              Rasterzelle<br />
                              Gewichteter Stundenlohn: {cell.avgRate.toFixed(2)} EUR/h<br />
                              Baustellen: {cell.count}<br />
                              Min/Max: {cell.minRate.toFixed(2)} / {cell.maxRate.toFixed(2)} EUR/h
                            </Popup>
                          </Rectangle>
                        );
                      })}
                    </MapContainer>

                    {heatmapGeoPoints.length === 0 && (
                      <div className="jsx-style-464cba36a4" >
                        <div className="jsx-style-b5360e53d3" >
                          Keine geokodierten Datensätze im aktuellen Filter.
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="jsx-style-a75ced072b" >
                    <div className="jsx-style-f3f46cfc08" >
                      <div className="jsx-style-fba9fd3e71" >Geokodierte Baustellen</div>
                      <strong className="jsx-style-7e4b64e65c" >{heatmapGeoPoints.length}</strong>
                    </div>
                    <div className="jsx-style-f3f46cfc08" >
                      <div className="jsx-style-fba9fd3e71" >Ø Entfernung</div>
                      <strong className="jsx-style-7e4b64e65c" >
                        {geoRowsWithDistance.length > 0
                          ? `${(geoRowsWithDistance.reduce((sum, row) => sum + row.distanceKm, 0) / geoRowsWithDistance.length).toFixed(2)} km`
                          : '-'}
                      </strong>
                    </div>
                    <div className="jsx-style-f3f46cfc08" >
                      <div className="jsx-style-fba9fd3e71" >Korrelation Entfernung ↔ Stundenlohn</div>
                      <strong style={{ color: distanceCorrelation === null ? '#e2e8f0' : (distanceCorrelation < 0 ? '#22c55e' : distanceCorrelation > 0 ? '#f87171' : '#e2e8f0') }}>
                        {distanceCorrelation === null ? 'zu wenig Daten' : distanceCorrelation.toFixed(3)}
                      </strong>
                      <div className="jsx-style-7ee0cadc74" style={{ color: distanceCorrelationInterpretation.toneColor }}>
                        {distanceCorrelationInterpretation.label}
                      </div>
                      <div className="jsx-style-9df90ddb1e" >
                        {distanceCorrelationInterpretation.detail} (n={geoRowsWithDistance.length})
                      </div>
                    </div>
                  </div>

                  <div className="jsx-style-522c182bce" >
                    {distanceBands.map((band) => (
                      <div
                        key={band.key}
                        className="jsx-style-5604d4ee89" style={{ cursor: band.count > 0 ? 'pointer' : 'default' }}
                        title={band.count > 0 ? 'Details anzeigen' : 'Keine Daten'}
                        onClick={() => {
                          if (band.count === 0) return;
                          const detailRows = geoRowsWithDistance.filter((row) => row.distanceKm >= band.min && row.distanceKm < band.max);
                          openChartDetail(`Distanz ${band.label} (${detailRows.length})`, detailRows);
                        }}
                      >
                        <span className="jsx-style-c38c2c413d" >{band.label}</span>
                        <div className="jsx-style-c417510339" >
                          <div
                            className="jsx-style-4a3fa853cd" style={{ width: `${Math.min(100, (band.count / Math.max(1, geoRowsWithDistance.length)) * 100)}%`, background: getProfitabilityColor(band.avgRate, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}
                          />
                        </div>
                        <span className="jsx-style-2beabd5f88" >
                          {band.count} Baust. | {band.count > 0 ? `${band.avgRate.toFixed(2)} EUR/h` : '-'}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="jsx-style-3e8f940857" >
                    Hinweis: Du kannst zwischen Wärmewolke, Raster und Punkten wechseln. Im Wärmewolken-Modus richten sich die Farben nach Stundenlohn (rot = niedriger, gruen = hoeher), Punkte sind dabei bewusst transparent. Klick auf Rasterzelle, Punkt oder Distanzband oeffnet Details.
                  </div>
                </>
              )}

              {settingsChartView === 'distribution' && (
                <>
                  <h4 className="jsx-style-e919a4a93f" >Rentabilitäts-Verteilung</h4>
                  <div className="jsx-style-987bf308d7" >
                    {distributionData.map((item) => (
                      <div
                        key={item.label}
                        className="jsx-style-9fcfced7f4"
                        title="Details anzeigen"
                        onClick={() => {
                          const detailRows = analyticsRows.filter((row) => {
                            if (item.label.startsWith('<')) return row.hourlyRate < MIN_HOURLY_RATE;
                            if (item.label.startsWith('>=')) return row.hourlyRate >= VERY_GOOD_HOURLY_RATE;
                            if (item.label.startsWith(`${MIN_HOURLY_RATE.toFixed(0)}`)) {
                              return row.hourlyRate >= MIN_HOURLY_RATE && row.hourlyRate < NORMAL_HOURLY_RATE;
                            }
                            return row.hourlyRate >= NORMAL_HOURLY_RATE && row.hourlyRate < VERY_GOOD_HOURLY_RATE;
                          });
                          openChartDetail(`Verteilung ${item.label} (${detailRows.length})`, detailRows);
                        }}
                      >
                        <span>{item.label}</span>
                        <div className="jsx-style-0723c8c53a" >
                          <div className="jsx-style-4a3fa853cd" style={{ width: `${Math.min(100, (item.count / distributionMax) * 100)}%`, background: item.color }} />
                        </div>
                        <span className="jsx-style-076bc5d23f" >{item.count}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {settingsChartView === 'monthly' && (
                <>
                  <h4 className="jsx-style-e919a4a93f" >Monatliche Stunden (Auslastung)</h4>
                  {monthlyVolumeData.length > 0 ? (
                    <div className="jsx-style-6f7342715d" >
                      {monthlyVolumeData.map((item) => (
                        <div
                          key={item.key}
                          className="jsx-style-56989e3717"
                          title="Details anzeigen"
                          onClick={() => {
                            const detailRows = analyticsRowsByTypeChart.filter((row) => row.reportingDate && row.reportingDate.startsWith(item.key));
                            openChartDetail(
                              `Monat ${item.key} (${detailRows.length})`,
                              detailRows,
                              getChartDetailDateRange(item.key, 'month')
                            );
                          }}
                        >
                          <div className="jsx-style-8f8b875028" >{item.totalHours.toFixed(2)}h</div>
                          <div className="jsx-style-58bf7af198" style={{ height: `${Math.max(8, (item.totalHours / monthlyHoursMax) * 170)}px` }} />
                          <div className="jsx-style-e5ff04c028" >{item.key.slice(2)}</div>
                        </div>
                      ))}
                    </div>
                  ) : <div className="jsx-style-26123368f0" >Keine Stundendaten im aktuellen Filter.</div>}
                </>
              )}

              {settingsChartView === 'monthly-difference' &&
                renderDifferencePeriodCharts(monthlyDifferenceData, 'month', monthlyDifferenceScale)}

              {settingsChartView === 'yearly-difference' &&
                renderDifferencePeriodCharts(yearlyDifferenceData, 'year', yearlyDifferenceScale)}

              {settingsChartView === 'mast-ziel' && <MastZielAuswertung rows={analyticsRowsBase} />}

              {analyticsRows.length === 0 &&
                settingsChartView !== 'monthly-difference' &&
                settingsChartView !== 'yearly-difference' &&
                settingsChartView !== 'mast-ziel' && (
                <div className="jsx-style-01d5a6c673" >Keine Datensätze für die aktuelle Filter-/Sortierauswahl.</div>
              )}
            </div>
              </div>
            )}

            {settingsModalTab === "Nachkalkulation" && chartDetailOpen && (
              <div
                onClick={() => setChartDetailOpen(false)}
                className="jsx-style-03b50704e3"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="jsx-style-90c467e206"
                >
                  <div className="jsx-style-af2fc45b8e" >
                    <h4 className="jsx-style-c288d4367d" >{chartDetailTitle || 'Chart-Details'}</h4>
                    <button onClick={() => setChartDetailOpen(false)} className="jsx-style-00fe7effda" >
                      Schließen
                    </button>
                  </div>

                  <div className="jsx-style-29110f1af0" >
                    <input
                      type="text"
                      placeholder="Freitextsuche (Name, Status, Typ, Stadt, AB, Proforma / Erstellung)"
                      value={chartDetailSearch}
                      onChange={(e) => setChartDetailSearch(e.target.value)}
                      className="mast-input-base jsx-style-4b95a4f686"

                    />
                    <select
                      value={chartDetailStatusFilter}
                      onChange={(e) => setChartDetailStatusFilter(e.target.value)}
                      className="mast-input-base jsx-style-4b95a4f686"

                    >
                      {chartDetailStatusOptions.map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                    <select
                      value={chartDetailTypeFilter}
                      onChange={(e) => setChartDetailTypeFilter(e.target.value)}
                      className="mast-input-base jsx-style-4b95a4f686"

                    >
                      {chartDetailTypeOptions.map((type) => (
                        <option key={type} value={type}>{type}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      placeholder="Von dd.mm.yyyy (Proforma / Erstellung)"
                      value={normalizeDateValue(chartDetailDateFrom)}
                      onChange={(e) => setChartDetailDateFrom(e.target.value)}
                      onBlur={(e) => setChartDetailDateFrom(normalizeDateValue(e.target.value))}
                      className="mast-input-base jsx-style-4b95a4f686"

                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      placeholder="Bis dd.mm.yyyy (Proforma / Erstellung)"
                      value={normalizeDateValue(chartDetailDateTo)}
                      onChange={(e) => setChartDetailDateTo(e.target.value)}
                      onBlur={(e) => setChartDetailDateTo(normalizeDateValue(e.target.value))}
                      className="mast-input-base jsx-style-4b95a4f686"

                    />
                  </div>

                  <div className="jsx-style-fcf03ddbfd" >
                    Treffer: {chartDetailFilteredRows.length} von {chartDetailRows.length}
                  </div>

                  <div className="jsx-style-01570a5b66" >
                    <table className="jsx-style-b0faef9453" >
                      <thead>
                        <tr className="jsx-style-58b8e2e02c" >
                          <th onClick={() => toggleChartDetailSort('name')} className="jsx-style-76e2cba86d" >Name {chartDetailSortKey === 'name' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('status')} className="jsx-style-76e2cba86d" >Status {chartDetailSortKey === 'status' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('type')} className="jsx-style-76e2cba86d" >Typ {chartDetailSortKey === 'type' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('reportingDate')} className="jsx-style-76e2cba86d" >Proforma / Erstellung {chartDetailSortKey === 'reportingDate' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('abHsw')} className="jsx-style-76e2cba86d" >AB HSW {chartDetailSortKey === 'abHsw' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('abMueller')} className="jsx-style-76e2cba86d" >AB Müller {chartDetailSortKey === 'abMueller' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('stunden')} className="jsx-style-cf1682084b" >Stunden {chartDetailSortKey === 'stunden' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th onClick={() => toggleChartDetailSort('hourlyRate')} className="jsx-style-cf1682084b" >EUR/h {chartDetailSortKey === 'hourlyRate' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}</th>
                          <th
                            onClick={() => toggleChartDetailSort('differenceToMaximum')}
                            className="jsx-style-cf1682084b"
                            title="Netto-Istsumme minus Maximum-Zielwert"
                          >
                            Diff. Max. (EUR) {chartDetailSortKey === 'differenceToMaximum' ? (chartDetailSortDir === 'asc' ? '↑' : '↓') : ''}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {chartDetailFilteredRows.map((row, idx) => (
                          <tr
                            key={`${row.id || row.name}-${idx}`}
                            onClick={() => openProjectFromChartRow(row)}
                            className="jsx-style-8d553a01ce" style={{ background: idx % 2 === 0 ? '#0b1220' : '#0f172a' }}
                            title="Baustelle öffnen"
                          >
                            <td className="jsx-style-1d9cb69a47" >{row.name || '-'}</td>
                            <td className="jsx-style-9e5016c726" >{row.status || '-'}</td>
                            <td className="jsx-style-9e5016c726" >{row.type || '-'}</td>
                            <td className="jsx-style-9e5016c726" >{row.reportingDate ? `${row.reportingDate.slice(8, 10)}.${row.reportingDate.slice(5, 7)}.${row.reportingDate.slice(0, 4)}` : '-'}</td>
                            <td className="jsx-style-9e5016c726" >{row.abHsw || '-'}</td>
                            <td className="jsx-style-9e5016c726" >{row.abMueller || '-'}</td>
                            <td className="jsx-style-40afcbb479" >{Number(row.stunden || 0).toFixed(2)}</td>
                            <td className="jsx-style-76e43fcdf3" style={{ color: getProfitabilityColor(row.hourlyRate || 0, MIN_HOURLY_RATE, VERY_GOOD_HOURLY_RATE + 10) }}>{Number(row.hourlyRate || 0).toFixed(2)}</td>
                            <td
                              className="jsx-style-76e43fcdf3"
                              style={{ color: row.differenceToMaximum >= 0 ? '#22c55e' : '#ef4444' }}
                            >
                              {Number(row.differenceToMaximum || 0).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        {chartDetailFilteredRows.length === 0 && (
                          <tr>
                            <td colSpan={9} className="jsx-style-e1403052ca" >
                              Keine Baustellen für die aktuelle Filterauswahl.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {ordersExportPopupOpen && (
              <div
                onClick={() => setOrdersExportPopupOpen(false)}
                className="jsx-style-7b927d7b8f"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="jsx-style-dd9e9b8d84"
                >
                  <div className="jsx-style-af2fc45b8e" >
                    <h4 className="jsx-style-c288d4367d" >Aufträge Excel Export</h4>
                    <button onClick={() => setOrdersExportPopupOpen(false)} className="jsx-style-00fe7effda" >
                      Schließen
                    </button>
                  </div>

                  <div className="jsx-style-0f297a30d8" >
                    Filter nach Typ, Zeitraum (Erstellt am) und Status. Danach auswählbare Felder exportieren.
                  </div>

                  <div className="jsx-style-6297abcfeb" >
                    <div className="filter-multi" ref={ordersExportTypeFilterRef}>
                      <label className="filter-multi-label jsx-style-26123368f0" >Typ</label>
                      <button
                        type="button"
                        onClick={() => setOrdersExportTypeFilterOpen((prev) => !prev)}
                        className="filter-multi-toggle filter-multi-toggle-export"
                      >
                        <span className="filter-multi-toggle-text">{getMultiFilterSummary(ordersExportTypeFilter, orderExportTypeOptions)}</span>
                        <span className="filter-multi-arrow">▾</span>
                      </button>
                      {ordersExportTypeFilterOpen && (
                        <div className="filter-multi-menu filter-multi-menu-export">
                          {orderExportTypeOptions.map((option) => {
                            const checked = isMultiFilterChecked(option.value, ordersExportTypeFilter);
                            return (
                              <label
                                key={option.value}
                                className="filter-multi-option"
                                onDoubleClick={() => setOrdersExportTypeFilter([option.value])}
                              >
                                <input
                                  type="checkbox"
                                  className="filter-multi-checkbox"
                                  checked={checked}
                                  onChange={() => toggleMultiFilterValue(option.value, ordersExportTypeFilter, setOrdersExportTypeFilter, orderExportTypeOptions)}
                                />
                                <span className="filter-multi-option-text">{option.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="filter-multi" ref={ordersExportStatusFilterRef}>
                      <label className="filter-multi-label jsx-style-26123368f0" >Status</label>
                      <button
                        type="button"
                        onClick={() => setOrdersExportStatusFilterOpen((prev) => !prev)}
                        className="filter-multi-toggle filter-multi-toggle-export"
                      >
                        <span className="filter-multi-toggle-text">{getMultiFilterSummary(ordersExportStatusFilter, orderExportStatusOptions)}</span>
                        <span className="filter-multi-arrow">▾</span>
                      </button>
                      {ordersExportStatusFilterOpen && (
                        <div className="filter-multi-menu filter-multi-menu-export">
                          {orderExportStatusOptions.map((option) => {
                            const checked = isMultiFilterChecked(option.value, ordersExportStatusFilter);
                            return (
                              <label
                                key={option.value}
                                className="filter-multi-option"
                                onDoubleClick={() => setOrdersExportStatusFilter([option.value])}
                              >
                                <input
                                  type="checkbox"
                                  className="filter-multi-checkbox"
                                  checked={checked}
                                  onChange={() => toggleMultiFilterValue(option.value, ordersExportStatusFilter, setOrdersExportStatusFilter, orderExportStatusOptions)}
                                />
                                <span className="filter-multi-option-text">{option.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="jsx-style-fba9fd3e71" >Von Datum</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="dd.mm.yyyy"
                        value={normalizeDateValue(ordersExportDateFrom)}
                        onChange={(e) => setOrdersExportDateFrom(e.target.value)}
                        onBlur={(e) => setOrdersExportDateFrom(normalizeDateValue(e.target.value))}
                        className="mast-input-base jsx-style-f104274ab5"

                      />
                    </div>

                    <div>
                      <label className="jsx-style-fba9fd3e71" >Bis Datum</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="dd.mm.yyyy"
                        value={normalizeDateValue(ordersExportDateTo)}
                        onChange={(e) => setOrdersExportDateTo(e.target.value)}
                        onBlur={(e) => setOrdersExportDateTo(normalizeDateValue(e.target.value))}
                        className="mast-input-base jsx-style-f104274ab5"

                      />
                    </div>
                  </div>

                  <div className="jsx-style-3d3fd74086" >
                    <strong className="jsx-style-c38c2c413d" >Felder auswählen</strong>
                    <div className="jsx-style-fe667bdf0f" >
                      <button
                        onClick={selectAllOrdersExportFields}
                        className="jsx-style-23ec73fea8"
                      >
                        Alle wählen
                      </button>
                      <button
                        onClick={clearOrdersExportFields}
                        className="jsx-style-00fe7effda"
                      >
                        Alle abwählen
                      </button>
                    </div>
                  </div>

                  <div className="jsx-style-62f1300f66" >
                    <div className="jsx-style-5ab436d8dd" >
                      {ORDER_EXPORT_FIELD_OPTIONS.map((field) => {
                        const isChecked = ordersExportSelectedFields.includes(field.key);
                        return (
                          <label key={field.key} className="jsx-style-24240b655d" >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleOrdersExportField(field.key)}
                              className="jsx-style-1011606137"
                            />
                            <span>{field.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="jsx-style-3d3fd74086" >
                    <span className="jsx-style-0a90b13905" >
                      Treffer: {ordersExportRows.length} | Ausgewählte Felder: {ordersExportSelectedFields.length}
                    </span>
                    <button onClick={exportOrdersToExcel} className="jsx-style-84b41be2cc" >
                      Jetzt Aufträge exportieren
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      </>
    )}
    {fileViewer && (
      <Suspense fallback={<div role="status" className="jsx-style-9be8d82c8c" >Dateivorschau wird geladen…</div>}>
        <FileViewer
          fileName={fileViewer.fileName}
          fileNames={fileViewer.fileNames}
          projectName={fileViewer.projectName}
          url={fileViewer.url}
          onClose={() => setFileViewer(null)}
          onNavigate={async (fileName) => {
            const project = projects.find((item) => item.id === fileViewer.projectId);
            if (!project) {
              setToast("❌ Baustelle für diese Datei wurde nicht gefunden");
              return;
            }
            try {
              const url = await getProjectFileUrl(project, fileName);
              setFileViewer((current) => current ? { ...current, fileName, url } : current);
            } catch (error) {
              console.error("Dateivorschau konnte nicht gewechselt werden:", error);
              setToast("❌ Datei konnte nicht geöffnet werden");
              scheduleToastDismiss(2500);
            }
          }}
        />
      </Suspense>
    )}
    </div>
  );
}