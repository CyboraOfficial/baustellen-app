const MUELLER_POSITIONS = [
  { id: "graben", title: "LV-3047404 Graben 30/60 OF0", unit: "m" },
  { id: "montagegrube-nsp", title: "LV-3047424 Montagegrube Nsp OF0", unit: "Stück" },
  { id: "einsand-graben", title: "LV-3047427 Zul. Einsand. F-Grab bis 40cm Grabenbreite", unit: "m" },
  { id: "einsand-montagegrube", title: "LV-3047431 Zul. Einsand. Montagegrube", unit: "Stück" },
  { id: "bodenrakete", title: "LV-3053274 Boden-rakete für Schutzrohr bis d90", unit: "m" },
  { id: "kabelverlegen", title: "LV-3053327 Kabel bis 1,5 kg/m legen/ziehen", unit: "m" },
  { id: "kabel-ab-an-klemmen", title: "LV-3053666 1 kV Kabel ab- und wieder anklemmen", unit: "Stück" },
  { id: "muffe-montieren", title: "LV-3053657 1 kV Verb.-Muffe bis 16mm² montieren", unit: "Stück" },
  { id: "muffe-demontieren", title: "LV-3047490 1 kV Verb.-Muffe demontieren, Kunstst.", unit: "Stück" },
  { id: "endmuffe-montieren", title: "LV-3053662 1 kV spannungsfeste Endmuffe mont.", unit: "Stück" },
  { id: "kabelanschluss", title: "LV-3054198 Kabelanschluss bis 10mm² montieren", unit: "Stück" },
  { id: "netzanschluss", title: "LV-3039826 Netzanschluss herstellen elektr. SB", unit: "Stück" },
  { id: "netzanschluss-demontieren", title: "LV-3054170 Netzanschluss demontieren", unit: "Stück" },
  { id: "asphalt-fahrbahn", title: "LV-3047459 Aufn./wiederherst Asphalt in Fahrbahnen", unit: "m²" },
  { id: "asphalt-gehweg", title: "LV-3047579 Aufn./wiederherst Asphalt in Geh-/Radw.", unit: "m²" },
  { id: "platten-pflaster", title: "LV-3047443 Aufn. u. wiederherst. Platten/Pflaster", unit: "m²" },
  { id: "bordstein", title: "LV-3053265 Bordsteine in Beton aufnehmen/setzen", unit: "m" },
  { id: "rinnenpflaster", title: "LV-3053266 Rinnenpfl./-platten in Beton aufnehmen/setzen", unit: "m²" }
];

const POSITION_BY_ID = new Map(MUELLER_POSITIONS.map((position, index) => [
  position.id,
  { ...position, index }
]));

const DERIVED_POSITION_IDS = new Map([
  ["graben", "einsand-graben"],
  ["montagegrube-nsp", "einsand-montagegrube"]
]);

const ACTION_ORDER = ["ANS", "ÄND", "ABR", "ERW"];

const getPositionAssignment = (title) => {
  const actionMatch = title.match(/(?:^|\s|\()(ANS|ÄND|ABR|ERW)(?=\s|\)|$)/);
  const action = actionMatch?.[1] || null;
  const matches = [
    [/^Graben (ANS|ÄND|ABR|ERW) \(m\)$/, "graben"],
    [/^Montagegrube (ANS|ÄND|ABR) \(Stk\)$/, "montagegrube-nsp"],
    [/^Kabelverlegen (ANS|ÄND|ABR) \(m\)$/, "kabelverlegen"],
    [/^Kabel verlegen ERW \(m\)$/, "kabelverlegen"],
    [/^Boden-rakete für Schutzrohr bis d90 (ANS|ÄND|ABR) \(m\)$/, "bodenrakete"],
    [/^Muffen montieren (ANS|ÄND|ABR|ERW)\s*\(Stk\)$/, "muffe-montieren"],
    [/^Muffen demontieren (ANS|ÄND|ABR)\s*\(Stk\)$/, "muffe-demontieren"],
    [/^Endmuffen (ANS|ÄND|ABR) \(Stk\)$/, "endmuffe-montieren"],
    [/^Kabelanschluss (ANS|ÄND|ABR)(?: \(Stk\))?$/, "kabelanschluss"],
    [/^Graben Asphalt Fahrbahn \((ANS|ÄND|ABR|ERW)\) \(m²\)$/, "asphalt-fahrbahn"],
    [/^Graben Asphalt Gehweg \((ANS|ÄND|ABR|ERW)\) \(m²\)$/, "asphalt-gehweg"],
    [/^Graben Platten \/ Pflaster \((ANS|ÄND|ABR|ERW)\) \(m²\)$/, "platten-pflaster"]
  ];

  for (const [pattern, positionId] of matches) {
    const match = title.match(pattern);
    if (match) return { positionId, action: match[1] || action };
  }

  if (title === "Kabel An-/Abklemmen (Stk)") {
    return { positionId: "kabel-ab-an-klemmen", action: "ÄND" };
  }
  if (title === "Netzanschluss montieren ANS") {
    return { positionId: "netzanschluss", action: "ANS" };
  }
  if (title === "Netzanschluss demontieren (Stk)") {
    return { positionId: "netzanschluss-demontieren", action: "ABR" };
  }
  if (title === "Bordstein (m)") {
    return { positionId: "bordstein", action: null };
  }
  if (title === "Rinnenflussbahn (m²)") {
    return { positionId: "rinnenpflaster", action: null };
  }

  return null;
};

const toPositionCategory = (category, positionId, action) => {
  const position = POSITION_BY_ID.get(positionId);
  return {
    ...category,
    title: position.title,
    unit: position.unit,
    positionIndex: position.index,
    actionIndex: ACTION_ORDER.indexOf(action)
  };
};

export const MUELLER_UNASSIGNED_POSITIONS = [];

export function orderMuellerBillingCategories(categories) {
  const mapped = [];
  const remaining = [];

  categories.forEach((category) => {
    const assignment = getPositionAssignment(String(category?.title || ""));
    if (!assignment) {
      remaining.push(category);
      return;
    }

    const mappedCategory = toPositionCategory(category, assignment.positionId, assignment.action);
    mapped.push(mappedCategory);

    const derivedPositionId = DERIVED_POSITION_IDS.get(assignment.positionId);
    if (derivedPositionId) {
      mapped.push(toPositionCategory(mappedCategory, derivedPositionId, assignment.action));
    }
  });

  mapped.sort((a, b) =>
    (a.actionIndex < 0 ? ACTION_ORDER.length : a.actionIndex) -
      (b.actionIndex < 0 ? ACTION_ORDER.length : b.actionIndex) ||
    a.positionIndex - b.positionIndex
  );
  return { ordered: [...mapped, ...remaining], mapped, remaining };
}
