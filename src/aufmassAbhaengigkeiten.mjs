const groups = [
  {
    visible: (m) => m.aktion === "Montage",
    fields: ["netzanschlussBis1m", "netzanschlussUeber1m", "aufmassKabelErw"]
  },
  {
    visible: (m) => m.aktion === "Montage" && Number(m.netzanschlussBis1m) > 0,
    fields: ["muffenMontierenBis1m"]
  },
  {
    visible: (m) => m.aktion === "Montage" && Number(m.netzanschlussUeber1m) > 0,
    fields: [
      "muffenMontierenUeber1m", "muffenMontierenErw", "grabenTiefeBreite", "grabenKabelverlegen",
      "grabenKabelverlegenErw", "montagegrube", "bodenraketeAns",
      "endmuffenAns", "muffenDemoMontage", "grabenOberflaechenAns"
    ]
  },
  {
    visible: (m) => m.aktion === "Montage" && Number(m.netzanschlussUeber1m) > 0 && Number(m.montagegrube) > 0,
    fields: ["montagegrubeOberflaechenAns"]
  },
  {
    visible: (m) => m.aktion === "Demontage",
    fields: ["netzanschlussDemoAnzahl", "kabelanschlussAbr"]
  },
  {
    visible: (m) => m.aktion === "Demontage" && (Number(m.netzanschlussDemoAnzahl) > 0 || Number(m.kabelanschlussAbr) > 0),
    fields: [
      "muffenMontierenDemo", "endmuffenDemo", "grabenTiefeBreiteDemo",
      "grabenKabelverlegenDemo", "montagegrubeDemo", "bodenraketeAbr",
      "muffenDemo", "grabenOberflaechenAbr"
    ]
  },
  {
    visible: (m) => m.aktion === "Demontage" && (Number(m.netzanschlussDemoAnzahl) > 0 || Number(m.kabelanschlussAbr) > 0) && Number(m.montagegrubeDemo) > 0,
    fields: ["montagegrubeOberflaechenAbr"]
  },
  {
    visible: (m) => m.aktion === "Tausch",
    fields: ["kabelAnAbklemmenAnzahl", "kabelanschlussAend"]
  },
  {
    visible: (m) => m.aktion === "Tausch" && (Number(m.kabelAnAbklemmenAnzahl) > 0 || Number(m.kabelanschlussAend) > 0),
    fields: [
      "muffenMontierenTausch", "muffenDemoTausch", "grabenTiefeBreiteTausch",
      "grabenKabelverlegenTausch", "montagegrubeTausch", "bodenraketeAend",
      "endmuffenTausch", "grabenOberflaechenAend"
    ]
  },
  {
    visible: (m) => m.aktion === "Tausch" && (Number(m.kabelAnAbklemmenAnzahl) > 0 || Number(m.kabelanschlussAend) > 0) && Number(m.montagegrubeTausch) > 0,
    fields: ["montagegrubeOberflaechenAend"]
  }
];

const listFields = new Set([
  "grabenOberflaechenAns", "grabenOberflaechenAbr", "grabenOberflaechenAend",
  "montagegrubeOberflaechenAns", "montagegrubeOberflaechenAbr", "montagegrubeOberflaechenAend"
]);

export function getAufmassClearedFields(mast, field, value) {
  const before = { ...mast, aktion: mast.aktion || "Montage" };
  const after = { ...before, [field]: value };
  return [...new Set(groups.flatMap((group) =>
    group.visible(before) && !group.visible(after) ? group.fields : []
  ))];
}

export function hasAufmassValues(mast, fields) {
  return fields.some((field) => {
    const value = mast[field];
    return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== "" && value !== 0 && value !== "0";
  });
}

export function clearAufmassFields(mast, fields) {
  return { ...mast, ...Object.fromEntries(fields.map((field) => [field, listFields.has(field) ? [] : ""])) };
}
