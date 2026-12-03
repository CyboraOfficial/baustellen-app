const HSW_POSITION_CODES = [
  "LV-1.1.10", "LV-1.1.20", "LV-1.1.30", "LV-1.1.40",
  "LV-1.2.20", "LV-1.2.30", "LV-1.2.40",
  "LV-2.1.10", "LV-2.1.30", "LV-2.1.20", "LV-2.1.40",
  "LV-2.1.50", "LV-2.1.70", "LV-2.1.60", "LV-2.1.80",
  "LV-2.1.90", "LV-2.1.100", "LV-2.1.110", "LV-2.1.120",
  "LV-2.1.130", "LV-2.1.140", "LV-2.1.150", "LV-2.1.160",
  "LV-2.2.10", "LV-2.2.20", "LV-2.2.30", "LV-2.2.40",
  "LV-2.2.50", "LV-2.2.60", "LV-2.2.70", "LV-2.2.80",
  "LV-2.3.10", "LV-2.3.20", "LV-2.3.30", "LV-2.3.40",
  "LV-2.3.50", "LV-2.3.60", "LV-2.3.70", "LV-2.3.80",
  "LV-2.3.90", "LV-2.3.100", "LV-2.3.110", "LV-2.3.120",
  "LV-2.3.130", "LV-2.3.140", "LV-2.3.150",
  "LV-2.5.40", "LV-2.5.50", "LV-2.5.60", "LV-2.5.70",
  "LV-3.1.10", "LV-3.1.60"
];

const POSITION_INDEX = new Map(HSW_POSITION_CODES.map((code, index) => [code, index]));

const POSITION_TITLES = new Map([
  ["LV-1.2.20", "Störungseinsatz Gefahr im Verzug"],
  ["LV-1.2.30", "Kfz-, Geräte- und Mitarbeitereinsatz"],
  ["LV-2.2.20", "Steckdosenanschluss Montage an neu errichtetem Mast"],
  ["LV-2.2.30", "Mastleuchte montieren"],
  ["LV-2.2.40", "Mastleuchte demontieren"],
  ["LV-2.2.50", "Mastleuchte auswechseln"],
  ["LV-2.2.60", "Sicherungskasten montieren"],
  ["LV-2.2.70", "Sicherungskasten demontieren"],
  ["LV-2.2.80", "Sicherungskasten auswechseln"],
  ["LV-2.3.10", "Gehwegplatten und Verbundpflaster aufnehmen"],
  ["LV-2.3.20", "Gebundene Oberflächen aufbrechen"],
  ["LV-2.3.30", "Asphalttragschicht herstellen"],
  ["LV-2.3.40", "Asphaltdeckschicht herstellen"],
  ["LV-2.3.50", "Wiederverlegung von Gehwegplatten und Verbundpflaster"],
  ["LV-2.3.70", "Bordstein in Beton aufnehmen"],
  ["LV-2.3.80", "Rinnenflussbahn/-platten in Beton aufnehmen und wieder setzen"],
  ["LV-2.3.90", "Rasenkantensteine in Sand betten aufnehmen und wieder setzen"],
  ["LV-2.5.40", "Masttransport bis 8,00 m Lichtpunkthöhe"],
  ["LV-2.5.60", "Ausleger montieren"],
  ["LV-2.5.70", "Ausleger demontieren"],
  ["LV-3.1.10", "Zum Nachweis für eine Arbeitskraft"]
]);

const SOURCE_POSITION_CODES = new Map([
  ["Störungseinsatz Gefahr im Verzug", "LV-1.2.20"],
  ["Kfz-, Geräte- und Mitarbeitereinsatz", "LV-1.2.30"],
  ["Steckdosenanschluss montieren (Stk)", "LV-2.2.20"],
  ["LK montieren (Stk)", "LV-2.2.30"],
  ["LK demontieren (Stk)", "LV-2.2.40"],
  ["LK tauschen (Stk)", "LV-2.2.50"],
  ["SiKa montieren (Stk)", "LV-2.2.60"],
  ["SiKa demontieren (Stk)", "LV-2.2.70"],
  ["SiKa tauschen (Stk)", "LV-2.2.80"],
  ["Bordstein (Stk)", "LV-2.3.70"],
  ["Rinnenflussbahn (m²)", "LV-2.3.80"],
  ["Rasenkantenstein (Stk)", "LV-2.3.90"],
  ["Transport (Std)", "LV-2.5.40"],
  ["Ausleger montieren (Stk)", "LV-2.5.60"],
  ["Ausleger demontieren (Stk)", "LV-2.5.70"],
  ["Handarbeit (Std)", "LV-3.1.10"]
]);

const SURFACE_POSITION_CODES = new Map([
  ["Platten / Pflaster (m²)", ["LV-2.3.10", "LV-2.3.50"]],
  ["Asphalt / Bitum (m²)", ["LV-2.3.20", "LV-2.3.30", "LV-2.3.40"]]
]);

const getUnitAbbreviation = (unit) => unit === "Stück" ? "Stk" : unit;

const getPositionCategory = (category, code, unit = "Stück") => {
  const positionTitle = POSITION_TITLES.get(code);
  if (!positionTitle) return null;
  return {
    ...category,
    title: `${code} ${positionTitle} (${getUnitAbbreviation(unit)})`,
    unit,
    positionIndex: POSITION_INDEX.get(code)
  };
};

const getCategoryCode = (category) => {
  const title = String(category?.title || "");
  const knownCode = SOURCE_POSITION_CODES.get(title);
  if (knownCode) return knownCode;
  return title.match(/^(LV-\d+\.\d+\.\d+)/)?.[1] || null;
};

export const HSW_UNASSIGNED_POSITIONS = [];

export function orderHswBillingCategories(categories) {
  const mapped = [];
  const remaining = [];

  categories.forEach((category) => {
    const title = String(category?.title || "");
    const surfaceCodes = SURFACE_POSITION_CODES.get(title);
    if (surfaceCodes) {
      const positionUnit = "m²";
      surfaceCodes.forEach((code) => {
        const position = getPositionCategory(category, code, positionUnit);
        if (position) mapped.push(position);
      });
      return;
    }

    const code = getCategoryCode(category);
    const position = code?.startsWith("LV-2.1.") && POSITION_INDEX.has(code)
      ? {
          ...category,
          unit: "Stück",
          positionIndex: POSITION_INDEX.get(code)
        }
      : code && POSITION_TITLES.has(code)
        ? getPositionCategory(category, code, title.includes("(Std)") ? "Std" : title.includes("(m²)") ? "m²" : "Stück")
        : null;

    if (position) mapped.push(position);
    else remaining.push(category);
  });

  mapped.sort((a, b) => a.positionIndex - b.positionIndex);
  return { ordered: [...mapped, ...remaining], mapped, remaining };
}
