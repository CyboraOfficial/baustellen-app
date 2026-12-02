export const parseMastLabel = (label) => {
  const match = String(label || "").trim().match(/^(?:Mast\s*)?(\d+)([a-z]*)$/i);
  return match ? { number: Number(match[1]), suffix: (match[2] || "").toLowerCase() } : { number: null, suffix: "" };
};

const mastSuffixToIndex = (suffix) => {
  if (!suffix) return 0;
  return suffix.split("").reduce((acc, char) => acc * 26 + char.charCodeAt(0) - 96, 0);
};

const mastIndexToSuffix = (index) => {
  let suffix = "";
  while (index > 0) {
    index -= 1;
    suffix = String.fromCharCode(97 + (index % 26)) + suffix;
    index = Math.floor(index / 26);
  }
  return suffix;
};

export const getMastSortKey = (label, fallbackIndex = 0) => {
  const parsed = parseMastLabel(label);
  return { number: parsed.number ?? fallbackIndex, suffixIndex: mastSuffixToIndex(parsed.suffix) };
};

export const normalizeMastLabels = (masten = []) => {
  const entries = masten.map((mast, originalIndex) => ({ mast, originalIndex, ...parseMastLabel(mast?.mastLabel) }));
  const usedNumbers = new Set(entries.map((entry) => entry.number).filter((number) => Number.isFinite(number) && number > 0));
  let nextNumber = 1;
  const groups = new Map();
  entries.forEach((entry) => {
    let number = entry.number;
    if (!number || number < 1) {
      while (usedNumbers.has(nextNumber)) nextNumber += 1;
      number = nextNumber++;
      usedNumbers.add(number);
    }
    if (!groups.has(number)) groups.set(number, []);
    groups.get(number).push(entry);
  });
  return Array.from(groups.entries()).sort(([a], [b]) => a - b).flatMap(([number, group]) => {
    const uniqueSuffixes = new Set(group.map((item) => item.suffix)).size === group.length;
    return group.map((entry, index) => {
      const suffix = group.length === 1 || uniqueSuffixes ? entry.suffix : mastIndexToSuffix(index);
      return { ...entry.mast, mastLabel: `Mast ${number}${suffix}` };
    });
  });
};

export function parseMastNumbers(input) {
  const numbers = [];
  for (const part of input.split(",")) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error("Bitte gültige Mastnummern oder Bereiche eingeben, z.B. 1, 2, 5-8.");
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end - start > 10000 || numbers.length + end - start + 1 > 10000) {
      throw new Error("Bitte aufsteigende Mastnummern ab 1 und höchstens 10.000 Masten eingeben.");
    }
    for (let number = start; number <= end; number += 1) numbers.push(number);
  }
  return numbers;
}

export function nextMastNumber(masten, aufmassMasten) {
  const numbers = [...masten, ...aufmassMasten].map((mast) => parseMastLabel(mast?.mastLabel).number)
    .filter((number) => Number.isSafeInteger(number) && number > 0);
  return numbers.reduce((highest, number) => Math.max(highest, number), 0) + 1;
}

export function matchAufmassMasten(aufmassMasten, masten) {
  const ids = new Map();
  const labels = new Map();
  const add = (map, key, index) => map.set(key, map.has(key) ? -1 : index);
  const labelKey = (mast) => {
    const { number, suffix } = parseMastLabel(mast?.mastLabel);
    return number ? `${number}:${suffix}` : null;
  };
  masten.forEach((mast, index) => {
    if (mast?.id) add(ids, mast.id, index);
    const key = labelKey(mast);
    if (key) add(labels, key, index);
  });
  const links = aufmassMasten.map((mast) => {
    if (mast?.id && ids.has(mast.id)) return ids.get(mast.id);
    const key = labelKey(mast);
    const index = key ? (labels.get(key) ?? -1) : -1;
    return index >= 0 && mast?.id && masten[index]?.id ? -1 : index;
  });
  const counts = new Map();
  links.forEach((index) => {
    if (index >= 0) counts.set(index, (counts.get(index) || 0) + 1);
  });
  return links.map((index) => counts.get(index) === 1 ? index : -1);
}

export function addAufmassMasten(masten, aufmassMasten, neueMasten, generateAufmass) {
  const links = matchAufmassMasten(aufmassMasten, masten).map((index, aufmassIndex) => {
    if (index < 0) return -1;
    return parseMastLabel(aufmassMasten[aufmassIndex].mastLabel).number === parseMastLabel(masten[index].mastLabel).number ? index : -1;
  });
  const orphanIndices = links.flatMap((index, aufmassIndex) => index < 0 ? [aufmassIndex] : []);
  const all = [...masten, ...orphanIndices.map((index) => aufmassMasten[index]), ...neueMasten];
  const affected = new Set(neueMasten.map((mast) => parseMastLabel(mast.mastLabel).number));
  const groups = new Map();
  all.forEach((mast, index) => {
    const number = parseMastLabel(mast.mastLabel).number;
    if (!affected.has(number)) return;
    if (!groups.has(number)) groups.set(number, []);
    groups.get(number).push(index);
  });
  const labels = new Map();
  for (const [number, group] of groups) {
    if (group.length > 1) group.forEach((index, position) => labels.set(index, `Mast ${number}${mastIndexToSuffix(position)}`));
  }
  const withLabel = (mast, index) => labels.has(index) ? { ...mast, mastLabel: labels.get(index) } : mast;
  const updatedMasten = masten.map(withLabel);
  const orphanPositions = new Map(orphanIndices.map((index, position) => [index, position]));
  const updatedAufmass = aufmassMasten.map((mast, index) => {
    const link = links[index];
    const allIndex = link >= 0 ? link : masten.length + orphanPositions.get(index);
    return withLabel(mast, allIndex);
  });
  const added = neueMasten.map((mast, index) => withLabel(mast, masten.length + orphanIndices.length + index));
  return {
    masten: [...updatedMasten, ...added],
    aufmassMasten: [...updatedAufmass, ...added.flatMap((mast) => generateAufmass([mast]))]
  };
}

export function updateSharedMast(mast, field, value) {
  if (field === "lichtpunkthoehe") {
    const target = mast.aktion === "Demontage" ? "lphAlt" : "lphNeu";
    return { [target]: value };
  }
  return ["aktion", "mastTypAlt", "mastTypNeu", "lphAlt", "lphNeu"].includes(field) ? { [field]: value } : null;
}

export function syncSharedMast(mast, field, value, aufmassMasten, masten, index) {
  const changes = updateSharedMast(mast, field, value);
  if (!changes) return masten;
  const matchIndex = matchAufmassMasten(aufmassMasten, masten)[index];
  return matchIndex >= 0
    ? masten.map((item, mastIndex) => mastIndex === matchIndex ? { ...item, ...changes } : item)
    : masten;
}
