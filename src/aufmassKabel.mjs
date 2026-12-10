import { LK_SIKA_TAUSCH_ACTION } from "./projectTemplate.mjs";
import { getMontageGrabenBillingAction } from "./aufmassGraben.mjs";

const num = (value) => Number(String(value || "").replace(",", ".")) || 0;

export function calculateKabelSummen(masten) {
  const summen = { ans: 0, aend: 0, abr: 0, erw: 0, nichtZugeordnet: 0, gesamt: 0 };

  for (const mast of Array.isArray(masten) ? masten : []) {
    const menge = Number(String(mast.aufmassKabel || "").replace(",", ".")) || 0;
    summen.gesamt += menge;

    switch (mast.aktion || "Montage") {
      case "Montage":
        summen.ans += menge;
        const erw = Number(String(mast.aufmassKabelErw || "").replace(",", ".")) || 0;
        summen.erw += erw;
        summen.gesamt += erw;
        break;
      case "Tausch":
      case LK_SIKA_TAUSCH_ACTION:
        summen.aend += menge;
        break;
      case "Demontage":
        summen.abr += menge;
        break;
      default:
        summen.nichtZugeordnet += menge;
    }
  }

  return summen;
}

// Vorschlag nur, wenn auch Kabel im Graben verlegt wird (Issue #122).
export function getKabelverlegenMastSuggestion(existingValue, netzanschlussUeber1m, kabelImGraben) {
  if (existingValue !== undefined && existingValue !== null && String(existingValue).trim() !== "") return null;
  if (num(kabelImGraben) <= 0) return null;
  const anzahl = num(netzanschlussUeber1m);
  if (anzahl <= 0) return null;
  return String(Number((anzahl * 1.5).toFixed(2))).replace(".", ",");
}

function calculateErwPosition(masten, field, title) {
  const bucket = { title, total: 0, items: [] };
  for (const mast of Array.isArray(masten) ? masten : []) {
    if ((mast.aktion || "Montage") !== "Montage") continue;
    const menge = Number(String(mast[field] || "").replace(",", ".")) || 0;
    if (menge <= 0) continue;
    bucket.total += menge;
    bucket.items.push({ label: mast.mastLabel || "Mast ?", val: menge });
  }
  return bucket;
}

export function addKabelverlegenGrabenPosition(mast, mastLabel, kabelverlegenAns, kabelverlegenErw) {
  if ((mast.aktion || "Montage") !== "Montage") return;
  const menge = num(mast.grabenKabelverlegenErw);
  if (menge <= 0) return;

  const bucket = getMontageGrabenBillingAction(mast.grabenTiefeBreite) === "ERW"
    ? kabelverlegenErw
    : kabelverlegenAns;
  bucket.total += menge;
  bucket.items.push({ label: mastLabel, val: menge });
}

export function calculateMuffenMontierenErw(masten) {
  return calculateErwPosition(masten, "muffenMontierenErw", "Muffen montieren ERW (Stk)");
}
