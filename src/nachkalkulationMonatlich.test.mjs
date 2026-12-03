import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  aggregateYearlyNetDifferences,
  aggregateMonthlyNetDifferences,
  calculateNetDifferences,
  getReportingPeriodDateRange,
  resolveMonthlyReportingDate
} from "./nachkalkulationMonatlich.mjs";

test("Proforma-Datum wird bevorzugt und fehlende oder ungültige Werte fallen auf das Erstellungsdatum zurück", () => {
  assert.equal(resolveMonthlyReportingDate("15.02.2026", "2026-01-03T10:00:00Z"), "2026-02-15");
  assert.equal(resolveMonthlyReportingDate("", "2026-01-03T10:00:00Z"), "2026-01-03");
  assert.equal(resolveMonthlyReportingDate("31.02.2026", "2026-01-03"), "2026-01-03");
  assert.equal(resolveMonthlyReportingDate("", ""), "");
});

test("Monatsdifferenzen summieren Netto-Ist, Stunden-Ziele und Plus/Minus je Monat", () => {
  const result = aggregateMonthlyNetDifferences([
    { reportingDate: "2026-01-05", stunden: 10, gesamt: 700 },
    { reportingDate: "2026-01-20", stunden: 5, gesamt: 200 },
    { reportingDate: "2026-02-01", stunden: 2, gesamt: 100 },
    { reportingDate: "", stunden: 8, gesamt: 900 },
    { reportingDate: "2026-02-08", stunden: 0, gesamt: 900 }
  ], 56, 68.9);

  assert.deepEqual(result, [
    {
      key: "2026-02",
      count: 1,
      totalHours: 2,
      totalNet: 100,
      minimumTarget: 112,
      maximumTarget: 137.8,
      differenceToMinimum: -12,
      differenceToMaximum: -37.8
    },
    {
      key: "2026-01",
      count: 2,
      totalHours: 15,
      totalNet: 900,
      minimumTarget: 840,
      maximumTarget: 1033.5,
      differenceToMinimum: 60,
      differenceToMaximum: -133.5
    }
  ]);
});

test("Jahresdifferenzen fassen alle Monate des Jahres zusammen und ordnen Jahre absteigend", () => {
  const result = aggregateYearlyNetDifferences([
    { reportingDate: "2025-02-15", stunden: 5, gesamt: 250 },
    { reportingDate: "2026-01-05", stunden: 10, gesamt: 700 },
    { reportingDate: "2026-11-20", stunden: 2, gesamt: 100 },
    { reportingDate: "2026-14-20", stunden: 8, gesamt: 900 }
  ], 56, 68.9);

  assert.deepEqual(result, [
    {
      key: "2026",
      count: 2,
      totalHours: 12,
      totalNet: 800,
      minimumTarget: 672,
      maximumTarget: 826.8,
      differenceToMinimum: 128,
      differenceToMaximum: -26.8
    },
    {
      key: "2025",
      count: 1,
      totalHours: 5,
      totalNet: 250,
      minimumTarget: 280,
      maximumTarget: 344.5,
      differenceToMinimum: -30,
      differenceToMaximum: -94.5
    }
  ]);
});

test("Differenzen je Baustelle und Datumsbereiche für Monats- und Jahresdetails sind korrekt", () => {
  assert.deepEqual(calculateNetDifferences(900, 15, 56, 68.9), {
    minimumTarget: 840,
    maximumTarget: 1033.5,
    differenceToMinimum: 60,
    differenceToMaximum: -133.5
  });
  assert.deepEqual(getReportingPeriodDateRange("2024-02", "month"), {
    from: "2024-02-01",
    to: "2024-02-29"
  });
  assert.deepEqual(getReportingPeriodDateRange("2025", "year"), {
    from: "2025-01-01",
    to: "2025-12-31"
  });
  assert.equal(getReportingPeriodDateRange("2026-13", "month"), null);
});
