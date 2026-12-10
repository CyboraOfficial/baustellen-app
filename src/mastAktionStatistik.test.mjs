import test from "node:test";
import assert from "node:assert/strict";
import { countMastActions } from "./mastAktionStatistik.mjs";
import { LK_SIKA_TAUSCH_ACTION } from "./projectTemplate.mjs";

test("LK-/SiKa-Tausch zählt nicht als Mast-Montage oder -Demontage", () => {
  assert.deepEqual(countMastActions([{ aktion: LK_SIKA_TAUSCH_ACTION }]), { montageCount: 0, demontageCount: 0 });
});

test("Demontage zählt nur als Demontage", () => {
  assert.deepEqual(countMastActions([{ aktion: "Demontage" }]), { montageCount: 0, demontageCount: 1 });
});

test("Montage und Tausch werden korrekt gezählt", () => {
  assert.deepEqual(
    countMastActions([{ aktion: "Montage" }, { aktion: "Tausch" }, { typ: "montage" }, {}]),
    { montageCount: 3, demontageCount: 1 }
  );
});

test("Ungültige Eingaben ergeben 0", () => {
  assert.deepEqual(countMastActions(null), { montageCount: 0, demontageCount: 0 });
});
