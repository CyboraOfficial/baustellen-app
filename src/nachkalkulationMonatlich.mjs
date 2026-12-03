const toIsoDate = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  const germanMatch = raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  const match = isoMatch || germanMatch;
  if (!match) return "";

  const year = Number(isoMatch ? match[1] : match[3]);
  const month = Number(match[2]);
  const day = Number(isoMatch ? match[3] : match[1]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }

  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const roundCurrency = (value) => {
  const sign = Math.sign(value);
  return sign * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
};

export const calculateNetDifferences = (totalNet, hours, minimumHourlyRate, maximumHourlyRate) => {
  const net = Number(totalNet) || 0;
  const totalHours = Number(hours) || 0;
  const minimumTarget = roundCurrency(totalHours * minimumHourlyRate);
  const maximumTarget = roundCurrency(totalHours * maximumHourlyRate);

  return {
    minimumTarget,
    maximumTarget,
    differenceToMinimum: roundCurrency(net - minimumTarget),
    differenceToMaximum: roundCurrency(net - maximumTarget)
  };
};

export const resolveMonthlyReportingDate = (proformaDate, createdDate) =>
  toIsoDate(proformaDate) || toIsoDate(createdDate);

const aggregateNetDifferencesByPeriod = (rows, minimumHourlyRate, maximumHourlyRate, periodLength) => {
  const months = new Map();

  rows.forEach((row) => {
    const reportingDate = toIsoDate(row.reportingDate);
    const hours = Number(row.stunden) || 0;
    if (!reportingDate || hours <= 0) return;

    const periodKey = reportingDate.slice(0, periodLength);
    if (!months.has(periodKey)) {
      months.set(periodKey, {
        key: periodKey,
        count: 0,
        totalHours: 0,
        totalNet: 0
      });
    }

    const period = months.get(periodKey);
    period.count += 1;
    period.totalHours += hours;
    period.totalNet += Number(row.gesamt) || 0;
  });

  return Array.from(months.values())
    .map((period) => {
      const totalNet = roundCurrency(period.totalNet);
      const differences = calculateNetDifferences(totalNet, period.totalHours, minimumHourlyRate, maximumHourlyRate);
      return {
        ...period,
        totalNet,
        ...differences
      };
    })
    .sort((a, b) => b.key.localeCompare(a.key));
};

export const aggregateMonthlyNetDifferences = (rows, minimumHourlyRate, maximumHourlyRate) =>
  aggregateNetDifferencesByPeriod(rows, minimumHourlyRate, maximumHourlyRate, 7);

export const aggregateYearlyNetDifferences = (rows, minimumHourlyRate, maximumHourlyRate) =>
  aggregateNetDifferencesByPeriod(rows, minimumHourlyRate, maximumHourlyRate, 4);

export const getReportingPeriodDateRange = (periodKey, periodType) => {
  if (periodType === "year") {
    const match = String(periodKey || "").match(/^(\d{4})$/);
    if (!match) return null;
    return { from: `${match[1]}-01-01`, to: `${match[1]}-12-31` };
  }

  const match = String(periodKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12) return null;

  return {
    from: `${match[1]}-${match[2]}-01`,
    to: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, "0")}`
  };
};
