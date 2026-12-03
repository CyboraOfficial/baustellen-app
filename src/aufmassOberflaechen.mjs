export const SURFACE_OPTIONS = [
  { value: "Grass", label: "Gras / Acker" },
  { value: "Platten", label: "Platten / Pflaster" },
  { value: "Asphalt", label: "Asphalt / Bitum" }
];

export const GRABEN_SURFACE_OPTIONS = [
  { value: "Platten", label: "Platten / Pflaster" },
  { value: "AsphaltFahrbahn", label: "Asphalt Fahrbahn" },
  { value: "AsphaltGehweg", label: "Asphalt Gehweg" }
];

export const normalizeSurfaceType = (value) => {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "Grass";
  if (["grass", "gras", "gras/acker", "gras / acker", "gruen", "grün", "gras/ acker", "gras acker"].includes(raw)) return "Grass";
  if (["platten", "pflaster", "platten/pflaster", "platten / pflaster"].includes(raw)) return "Platten";
  if (["asphalt", "bitum", "asphalt/bitum", "asphalt / bitum"].includes(raw)) return "Asphalt";
  return "Grass";
};

export const getSurfaceLabel = (surface) => SURFACE_OPTIONS.find((opt) => opt.value === normalizeSurfaceType(surface))?.label || "Gras / Acker";

export const normalizeGrabenSurfaceType = (value) => {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "asphaltfahrbahn" || raw === "asphalt fahrbahn") return "AsphaltFahrbahn";
  if (raw === "asphaltgehweg" || raw === "asphalt gehweg") return "AsphaltGehweg";
  const normalized = normalizeSurfaceType(value);
  return normalized === "Asphalt" ? "AsphaltFahrbahn" : normalized;
};

export const getGrabenSurfaceLabel = (surface) =>
  GRABEN_SURFACE_OPTIONS.find((opt) => opt.value === normalizeGrabenSurfaceType(surface))?.label || "Gras / Acker";

export const getMuellerSurfaceCategoryName = (surfaceType, labelSuffix, detailLabel) => {
  const isGraben = detailLabel === "Graben";
  const normalized = isGraben ? normalizeGrabenSurfaceType(surfaceType) : normalizeSurfaceType(surfaceType);
  if (normalized === "Grass") return null;
  const label = isGraben ? getGrabenSurfaceLabel(normalized) : getSurfaceLabel(normalized);
  return `Graben ${label}${labelSuffix ? ` ${labelSuffix}` : ""}`;
};

export const normalizeGrabenSurfaces = (surfaces) => {
  if (!Array.isArray(surfaces)) return [];
  return surfaces
    .filter((entry) => entry && typeof entry === "object")
    .map((entry, idx) => ({
      id: entry.id || `graben-${idx}`,
      typ: normalizeGrabenSurfaceType(entry.typ),
      laenge: entry.laenge || ""
    }));
};

export const migrateGrabenSurfaces = (existingList, legacyTyp, legacyLaenge) => {
  const normalized = normalizeGrabenSurfaces(existingList);
  if (normalized.length > 0) return normalized;
  const typ = normalizeGrabenSurfaceType(legacyTyp || "Grass");
  if (typ === "Grass") return [];
  const laenge = legacyLaenge || "";
  if (!laenge || Number(String(laenge).replace(",", ".")) <= 0) return [];
  return [{ id: `graben-legacy-${Math.random().toString(36).slice(2, 7)}`, typ, laenge }];
};
