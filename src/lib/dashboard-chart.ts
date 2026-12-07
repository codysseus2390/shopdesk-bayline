export type DashboardChartMetric =
  "gross_profit" | "sales" | "gross_profit_per_car" | "tires_sold" | "car_count";

export interface DashboardMonth {
  month: string;
  totals: {
    sales: number | null;
    gross_profit: number | null;
    tires_sold: number | null;
    car_count: number | null;
    gp_per_car: number | null;
    as_of?: string | null;
    complete?: boolean;
    coverage?: Partial<
      Record<
        "sales" | "gross_profit" | "tires_sold" | "car_count",
        { records_missing_value: number }
      >
    >;
  };
}

export type DashboardChartRow = Record<string, number | string | null> & {
  month: string;
  monthKey: string;
};

export interface DashboardDailyValue {
  business_date: string;
  gross_profit: number | null;
  tires_sold: number | null;
  car_count: number | null;
}

/** The last 20 completed shop days, with missing entries kept as gaps. */
export function buildDashboardDailySparkline(
  daily: DashboardDailyValue[],
  metric: "gross_profit" | "tires_sold" | "car_count",
  today: string,
): { through: string; points: { date: string; value: number | null }[] } {
  const byDate = new Map(daily.map((row) => [row.business_date, row]));
  const dates: string[] = [];
  let date = today;
  for (let i = 0; i < 20; i++) {
    date = previousBusinessDay(date);
    dates.push(date);
  }
  return {
    through: dates[0]!,
    points: dates.reverse().map((businessDate) => {
      const value = byDate.get(businessDate)?.[metric];
      return {
        date: businessDate,
        value: typeof value === "number" && Number.isFinite(value) ? value : null,
      };
    }),
  };
}

const MONTHS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

/** Comparable completed monthly values only; never compare daily, weekly and MTD totals as a trend. */
export function buildDashboardSparkline(
  monthly: DashboardMonth[],
  metric: DashboardChartMetric,
  shopToday: string,
): { year: string; points: { month: string; value: number | null }[] } | null {
  const currentMonth = shopToday.slice(0, 7);
  const completed = monthly.filter(
    (entry) =>
      /^\d{4}-(0[1-9]|1[0-2])$/.test(entry.month) &&
      entry.month < currentMonth &&
      !incompleteMetric(entry, metric) &&
      metricValue(entry, metric) !== null,
  );
  const year = completed
    .map((entry) => entry.month.slice(0, 4))
    .sort()
    .at(-1);
  if (!year) return null;
  const latestMonth = completed
    .filter((entry) => entry.month.startsWith(`${year}-`))
    .map((entry) => entry.month)
    .sort()
    .at(-1)!;
  const points = MONTHS.filter((month) => `${year}-${month}` <= latestMonth).map((month) => ({
    month: `${year}-${month}`,
    value: metricValue(
      monthly.find(
        (entry) => entry.month === `${year}-${month}` && !incompleteMetric(entry, metric),
      ),
      metric,
    ),
  }));
  return { year, points };
}

function incompleteMetric(
  month: DashboardMonth | undefined,
  metric: DashboardChartMetric,
): boolean {
  if (month?.totals.complete === false) return true;
  const fields =
    metric === "gross_profit_per_car" ? (["gross_profit", "car_count"] as const) : [metric];
  return fields.some((field) => {
    const coverage =
      month?.totals.coverage?.[field as "sales" | "gross_profit" | "tires_sold" | "car_count"];
    return coverage ? coverage.records_missing_value > 0 : false;
  });
}

function metricValue(
  month: DashboardMonth | undefined,
  metric: DashboardChartMetric,
): number | null {
  if (!month) return null;
  const value = metric === "gross_profit_per_car" ? month.totals.gp_per_car : month.totals[metric];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Builds January–December chart rows from the same monthly records used by Numbers.
 * The current shop month is removed from the solid series and exposed separately as MTD.
 */
export function buildDashboardChart(
  monthly: DashboardMonth[],
  metric: DashboardChartMetric,
  shopToday: string,
): {
  years: string[];
  rows: DashboardChartRow[];
  currentYear: string;
  currentMonth: string;
} | null {
  const available = monthly.filter(
    (entry) => /^\d{4}-(0[1-9]|1[0-2])$/.test(entry.month) && entry.month <= shopToday.slice(0, 7),
  );
  if (available.length === 0) return null;

  const currentYear = shopToday.slice(0, 4);
  const currentMonth = shopToday.slice(0, 7);
  const years = Array.from(new Set(available.map((entry) => entry.month.slice(0, 4)))).sort();
  const rows = MONTHS.map((monthNumber) => {
    const monthKey = `${currentYear}-${monthNumber}`;
    const label = new Date(`2000-${monthNumber}-01T00:00:00Z`).toLocaleString(undefined, {
      timeZone: "UTC",
      month: "short",
    });
    const row: DashboardChartRow = { month: label, monthKey };

    for (const year of years) {
      const recordKey = `${year}-${monthNumber}`;
      const entry = available.find((month) => month.month === recordKey);
      const value = metricValue(entry, metric);
      const partial =
        (year === currentYear && recordKey === currentMonth) || incompleteMetric(entry, metric);
      row[year] = partial ? null : value;
      row[`${year}__mtd`] = partial ? value : null;
      row[`${year}__as_of`] = entry?.totals.as_of ?? null;
    }

    return row;
  });

  return { years, rows, currentYear, currentMonth };
}
import { previousBusinessDay } from "./dashboard-week";
