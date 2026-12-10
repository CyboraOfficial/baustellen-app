// Zählt Mast-Montagen und -Demontagen für die Nachkalkulation.
// Nur exakte Aktionen zählen: "LK / SiKa Tausch" ist kein Mastwechsel
// und "Demontage" darf nicht als "Montage" gelten (Issue #123).
export function countMastActions(masten = []) {
  let montageCount = 0;
  let demontageCount = 0;

  (Array.isArray(masten) ? masten : []).forEach((m) => {
    const action = String(m?.aktion || m?.typ || "").trim().toLowerCase();
    if (action === "tausch") {
      montageCount += 1;
      demontageCount += 1;
    } else if (action === "montage") {
      montageCount += 1;
    } else if (action === "demontage") {
      demontageCount += 1;
    }
  });

  return { montageCount, demontageCount };
}
