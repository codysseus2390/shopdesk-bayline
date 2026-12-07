import { TvMetricCard, type TvPeriodValue } from "./tv-metric-card";
import { TvProductivityCard } from "./tv-productivity-card";
import { formatCount, formatCurrency } from "@/lib/metrics-math";
import { goalProgress, weekTrend } from "@/lib/tv-display";
import type { useDashboard } from "@/routes/_authenticated/hub";

type DashboardData = NonNullable<ReturnType<typeof useDashboard>["data"]>;
type MetricKey = "gross_profit" | "tires_sold" | "car_count";

function monthDay(date: string | null | undefined, withWeekday = false): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: withWeekday ? "short" : undefined,
    month: "short",
    day: "numeric",
  });
}

function stat(
  label: string,
  value: number | null,
  format: (input: number | null) => string,
  hint?: string | null,
): TvPeriodValue {
  return {
    label,
    ...(hint ? { hint } : {}),
    value: value === null ? "—" : format(value),
    empty: value === null,
  };
}

export function TvNumbersScreen({ dashboard }: { dashboard: DashboardData | undefined }) {
  const prev = dashboard?.previousDayRow;
  const dayBefore = dashboard?.priorBusinessDayRow;
  const week = dashboard?.week;
  const mtd = dashboard?.mtd;
  const previousMonth = dashboard?.previousMonth;
  const previousWeek = dashboard?.previousWeek;
  const asOf = monthDay(mtd?.as_of);
  const monthKicker = asOf ? `Mtd · as of ${asOf}` : "Mtd";
  const previousMonthHint =
    previousMonth?.complete === false && previousMonth.as_of
      ? `· partial · ${monthDay(previousMonth.as_of) ?? previousMonth.as_of}`
      : null;
  const previousDayHint = monthDay(dashboard?.previousDay, true);
  const dayBeforeHint = monthDay(dashboard?.priorBusinessDay, true);

  const metrics: {
    key: MetricKey;
    label: string;
    accent: "green" | "orange";
    currency: boolean;
    values: [
      number | null,
      number | null,
      number | null,
      number | null,
      number | null,
      number | null,
    ];
    format: (value: number | null) => string;
  }[] = [
    {
      key: "gross_profit",
      label: "Gross profit",
      accent: "green",
      currency: true,
      values: [
        mtd?.gross_profit ?? null,
        previousMonth?.gross_profit ?? null,
        week?.gross_profit ?? null,
        previousWeek?.gross_profit ?? null,
        prev?.gross_profit ?? null,
        dayBefore?.gross_profit ?? null,
      ],
      format: formatCurrency,
    },
    {
      key: "tires_sold",
      label: "Tires sold",
      accent: "orange",
      currency: false,
      values: [
        mtd?.tires_sold ?? null,
        previousMonth?.tires_sold ?? null,
        week?.tires_sold ?? null,
        previousWeek?.tires_sold ?? null,
        prev?.tires_sold ?? null,
        dayBefore?.tires_sold ?? null,
      ],
      format: formatCount,
    },
    {
      key: "car_count",
      label: "Car count",
      accent: "green",
      currency: false,
      values: [
        mtd?.car_count ?? null,
        previousMonth?.car_count ?? null,
        week?.car_count ?? null,
        previousWeek?.car_count ?? null,
        prev?.car_count ?? null,
        dayBefore?.car_count ?? null,
      ],
      format: formatCount,
    },
  ];

  return (
    <div className="tvx-cards">
      {metrics.map((metric) => {
        const savedGoal = dashboard?.mtd.goals?.[metric.key] ?? null;
        const goalValue =
          typeof savedGoal === "number" && Number.isFinite(savedGoal) ? savedGoal : null;
        const progress = goalProgress(metric.values[0], goalValue);
        return (
          <TvMetricCard
            key={metric.label}
            label={metric.label}
            accent={metric.accent}
            currency={metric.currency}
            month={{
              label: monthKicker,
              value: metric.values[0] === null ? "—" : metric.format(metric.values[0]),
              empty: metric.values[0] === null,
            }}
            trend={weekTrend(metric.values[2], metric.values[3])}
            goal={{
              actual: metric.values[0],
              goal: goalValue,
              goalLabel: goalValue === null || !progress ? "" : metric.format(goalValue),
            }}
            periods={[
              stat("Prev. month", metric.values[1], metric.format, previousMonthHint),
              stat("This week", metric.values[2], metric.format),
              stat("Prev. week", metric.values[3], metric.format),
              stat(
                "Prev. day",
                metric.values[4],
                metric.format,
                previousDayHint ? `· ${previousDayHint}` : null,
              ),
              stat(
                "Day before",
                metric.values[5],
                metric.format,
                dayBeforeHint ? `· ${dayBeforeHint}` : null,
              ),
              stat("Monthly goal", goalValue, metric.format),
            ]}
          />
        );
      })}
      <TvProductivityCard
        mechanics={dashboard?.mechanics}
        restricted={dashboard?.productivity_visible === false}
      />
    </div>
  );
}
