const num = (value) => Number(String(value || "").replace(",", ".")) || 0;

export function getMontageGrabenBillingAction(laenge) {
  return num(laenge) > 25 ? "ERW" : "ANS";
}

export function addMontageGrabenPositionen(mast, mastLabel, data, oberflaechen, addSurface) {
  const laenge = num(mast.grabenTiefeBreite);
  const kategorie = getMontageGrabenBillingAction(laenge);
  const bucket = kategorie === "ERW" ? data.grabenErw : data.grabenAns;

  if (laenge > 0) {
    bucket.total += laenge;
    bucket.items.push({ label: mastLabel, val: laenge });
  }
  oberflaechen.forEach((entry) => {
    const surfaceLength = num(entry.laenge);
    if (surfaceLength > 0) addSurface(entry.typ, surfaceLength, 0.5, `(${kategorie})`, "Graben");
  });
}
