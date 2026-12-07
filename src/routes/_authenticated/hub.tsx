import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartNoAxesCombined, Trophy } from "lucide-react";
import { getDashboard } from "@/lib/metrics.functions";
import { AppShell } from "@/components/app-shell";
import { AccessGate, useShopContext } from "@/components/access-gate";
import { MetricCard } from "@/components/metric-card";
import { MobileDashboard } from "@/components/mobile-dashboard";
import {
  DashboardMiddleRow,
  MechanicProductivityPanel,
  SystemSettingsPanel,
} from "@/components/dashboard-panels";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount, formatCurrency } from "@/lib/metrics-math";
import { usePermissions } from "@/components/use-permissions";
import {
  buildDashboardChart,
  buildDashboardDailySparkline,
  type DashboardChartMetric,
} from "@/lib/dashboard-chart";
import { weeklyGoalNote } from "@/lib/dashboard-week";
import type { GoalRules } from "@/lib/numbers-math";
import { mechanicProductivityTarget } from "@/lib/productivity-math";
import { TvNotificationPanel } from "@/components/tv-notification-panel";

export const Route = createFileRoute("/_authenticated/hub")({
  head: () => ({
    meta: [
      { title: "Dashboard — Bayline Hub" },
      {
        name: "description",
        content: "Today and month-to-date shop numbers from confirmed Bayline records.",
      },
      { property: "og:title", content: "Dashboard — Bayline Hub" },
      { property: "og:description", content: "Confirmed daily and monthly shop numbers." },
    ],
  }),
  component: () => (
    <AccessGate>
      <Dashboard />
    </AccessGate>
  ),
});

/** Dashboard numbers refresh on their own and whenever the tab is focused, so an
 *  import saved on another device reaches this screen (and the shop day rolls over). */
export function useDashboard() {
  const fetchDashboard = useServerFn(getDashboard);
  return useQuery({
    queryKey: ["dashboard"],
    queryFn: () => fetchDashboard(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}

type KpiKey = "gross_profit" | "tires_sold" | "car_count";

function Dashboard() {
  const { data, isLoading, error } = useDashboard();
  const { data: shopContext } = useShopContext();
  const perms = usePermissions();
  const pending = shopContext?.pendingCount ?? 0;
  const productivityRules = (perms.settings?.goal_rules ?? null) as GoalRules | null;
  const productivityTarget = (technician: string) =>
    data?.today ? mechanicProductivityTarget(technician, productivityRules, data.today) : null;
  const hidden = perms.settings?.hidden_widgets ?? [];
  const shows = (key: string) => !hidden.includes(key);
  const goalNote = (key: string, actual: number | null) => {
    const goal = data?.mtd.goals[key];
    if (goal === null || goal === undefined || actual === null) return undefined;
    const percent = goal > 0 ? Math.round((actual / goal) * 100) : null;
    return percent === null ? undefined : `${percent}% of the monthly goal`;
  };
  const today = data?.previousDayRow;
  const todayGp = today?.gross_profit ?? null;
  const todayCars = today?.car_count ?? null;
  const previousDayCardLabel = data?.previousDay
    ? new Date(`${data.previousDay}T00:00:00Z`).toLocaleDateString(undefined, {
        timeZone: "UTC",
        weekday: "short",
        month: "numeric",
        day: "numeric",
      })
    : null;

  const previousDayValues = {
    gross_profit: todayGp,
    tires_sold: today?.tires_sold ?? null,
    car_count: todayCars,
  };
  const weeklyHint = (key: KpiKey): string | undefined =>
    !data ? undefined : weeklyGoalNote(data.week[key], data.week.goals[key]);
  const monthlyHint = (key: KpiKey): string | undefined => {
    if (!data) return undefined;
    const missing = data.mtd.coverage[key].days_missing_value;
    const field =
      key === "gross_profit" ? "gross profit" : key === "tires_sold" ? "tire count" : "car count";
    return missing > 0 ? `${missing} saved day(s) have no ${field}` : goalNote(key, data.mtd[key]);
  };
  const kpiProps = (key: KpiKey, currency: boolean) => {
    const format = currency ? formatCurrency : formatCount;
    return {
      periodLabel: shows("mtd") ? "Month to date" : "This week",
      value: format((shows("mtd") ? data?.mtd[key] : data?.week[key]) ?? null),
      hint: shows("mtd") ? monthlyHint(key) : weeklyHint(key),
      supportingValues: [
        ...(shows("mtd")
          ? [
              {
                label:
                  data?.previousMonth.complete === false && data.previousMonth.as_of
                    ? `Previous month · partial as of ${data.previousMonth.as_of}`
                    : "Previous month",
                value: format(data?.previousMonth[key] ?? null),
              },
            ]
          : []),
        ...(shows("mtd")
          ? [{ label: "This week", value: format(data?.week[key] ?? null), hint: weeklyHint(key) }]
          : []),
        {
          label: "Previous week",
          value: format(data?.previousWeek[key] ?? null),
        },
        ...(shows("today")
          ? [
              {
                label: `Previous day${previousDayCardLabel ? ` · ${previousDayCardLabel}` : ""}`,
                value: format(previousDayValues[key]),
              },
            ]
          : []),
      ],
      sparkline: (
        <KpiSparkline
          trend={data ? buildDashboardDailySparkline(data.dailyTrend, key, data.today) : null}
          green={key === "gross_profit" || key === "car_count"}
        />
      ),
    };
  };
  const CHART_METRICS = [
    { key: "gross_profit", label: "Gross profit", currency: true },
    { key: "sales", label: "Sales", currency: true },
    { key: "tires_sold", label: "Tires sold", currency: false },
    { key: "car_count", label: "Car count", currency: false },
  ] as const;
  const [chartMetric, setChartMetric] = useState<DashboardChartMetric>("gross_profit");
  const chartId = useId().replace(/:/g, "");
  const chartMetricDef = CHART_METRICS.find((m) => m.key === chartMetric) ?? CHART_METRICS[0];

  const monthlyByYear = useMemo(() => {
    if (!data) return null;
    return buildDashboardChart(data.monthly, chartMetric, data.today);
  }, [data, chartMetric]);

  const YEAR_COLORS = [
    "color-mix(in oklch, var(--secondary) 75%, var(--foreground))",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
  ];

  const yearColor = (year: string, index: number) =>
    year === monthlyByYear?.currentYear
      ? "var(--primary)"
      : YEAR_COLORS[index % YEAR_COLORS.length];
  const partialMonth = monthlyByYear?.rows.find(
    (row) => row.monthKey === monthlyByYear.currentMonth,
  );
  const partialValue = partialMonth?.[`${monthlyByYear?.currentYear}__mtd`];

  return (
    <AppShell title="Dashboard" appearance="dashboard">
      {pending > 0 && (
        <Link
          to="/settings"
          className="mb-6 block rounded-md border border-accent bg-accent/10 px-4 py-3 text-sm font-semibold text-foreground"
        >
          {pending === 1
            ? "1 person is waiting for access"
            : `${pending} people are waiting for access`}{" "}
          — review in Settings
        </Link>
      )}

      {isLoading && <p className="text-muted-foreground">Loading confirmed records…</p>}
      {error && (
        <p className="text-destructive">
          {error instanceof Error ? error.message : "Could not load."}
        </p>
      )}

      {data && (
        <div className="dashboard-content space-y-4">
          <MobileDashboard
            data={data}
            showPreviousDay={shows("today")}
            showMonth={shows("mtd")}
            targetFor={productivityTarget}
          />
          <section aria-label="Dashboard KPIs">
            <div className="dashboard-kpi-area">
              <div className="stagger-in grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="min-w-0">
                  <MetricCard
                    appearance="dashboard"
                    label="Gross profit"
                    {...kpiProps("gross_profit", true)}
                  />
                </div>
                <div className="min-w-0">
                  <MetricCard
                    appearance="dashboard"
                    label="Tires sold"
                    {...kpiProps("tires_sold", false)}
                  />
                </div>
                <div className="min-w-0">
                  <MetricCard
                    appearance="dashboard"
                    label="Car count"
                    {...kpiProps("car_count", false)}
                  />
                </div>
                <div className="min-w-0">
                  {data.productivity_visible === false || !data.mechanics ? (
                    <Card className="h-full min-w-0 rounded-xl border-border bg-card">
                      <CardHeader>
                        <CardTitle className="text-base">Mechanic productivity</CardTitle>
                      </CardHeader>
                      <CardContent className="text-sm text-muted-foreground">
                        Productivity is restricted for your role.
                      </CardContent>
                    </Card>
                  ) : (
                    <MechanicProductivityPanel
                      mechanics={data.mechanics}
                      targetFor={productivityTarget}
                    />
                  )}
                </div>
              </div>
              <div className="mt-2 space-y-1 text-xs leading-relaxed text-muted-foreground">
                {shows("today") && !today && (
                  <p>No confirmed entry for the previous day yet. Nothing is assumed to be zero.</p>
                )}
              </div>
            </div>
          </section>

          <DashboardMiddleRow />

          {(shows("monthly_chart") || shows("ytd")) && (
            <section className="stagger-in grid items-start gap-3 lg:grid-cols-[minmax(0,2.2fr)_minmax(15rem,.9fr)_minmax(15rem,.9fr)]">
              {shows("monthly_chart") && (
                <Card className="dashboard-trend-panel min-w-0 rounded-2xl border-border bg-card lg:col-span-1">
                  <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 p-4 pb-2 sm:p-4 sm:pb-2">
                    <CardTitle className="flex items-center gap-2 font-body text-base font-semibold">
                      <ChartNoAxesCombined className="h-5 w-5 text-primary" aria-hidden="true" />
                      Monthly{" "}
                      {chartMetricDef.label === "Gross profit"
                        ? "Gross Profit"
                        : chartMetricDef.label}
                    </CardTitle>
                    <select
                      aria-label="Chart metric"
                      value={chartMetric}
                      onChange={(e) => setChartMetric(e.target.value as typeof chartMetric)}
                      className="h-9 rounded-full border border-border bg-background px-3 text-sm shadow-sm transition-shadow hover:shadow"
                    >
                      {CHART_METRICS.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </CardHeader>
                  <CardContent className="px-4 pb-3 sm:px-4 sm:pb-3">
                    {!monthlyByYear ? (
                      <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-5 text-sm text-muted-foreground">
                        No monthly totals yet. They appear as daily entries and reports are
                        confirmed.
                      </p>
                    ) : (
                      <>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                          <ul
                            aria-label="Chart legend"
                            className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
                          >
                            {monthlyByYear.years.map((year, i) => (
                              <li key={year} className="flex items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className="dashboard-chart-legend h-1 w-5 rounded-full"
                                  style={{ backgroundColor: yearColor(year, i) }}
                                />
                                {year}
                              </li>
                            ))}
                          </ul>
                          {typeof partialValue === "number" && (
                            <p className="rounded-full border border-primary/20 bg-primary/5 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                              {partialMonth?.month} {monthlyByYear.currentYear} · MTD{" "}
                              <strong className="ml-1 tabular-nums text-foreground">
                                {chartMetricDef.currency
                                  ? formatCurrency(partialValue)
                                  : formatCount(partialValue)}
                              </strong>
                            </p>
                          )}
                        </div>
                        <div className="dashboard-monthly-chart h-64 sm:h-72">
                          <ResponsiveContainer width="100%" height="100%">
                            <ComposedChart
                              accessibilityLayer
                              data={monthlyByYear.rows}
                              margin={{ top: 8, right: 12, left: 0, bottom: 6 }}
                            >
                              <CartesianGrid
                                stroke="var(--border)"
                                strokeDasharray="2 8"
                                strokeOpacity={0.45}
                                vertical={false}
                              />
                              <XAxis
                                dataKey="month"
                                interval={0}
                                angle={-45}
                                textAnchor="end"
                                height={38}
                                tickMargin={8}
                                padding={{ left: 6, right: 6 }}
                                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                                tickLine={false}
                                axisLine={false}
                              />
                              <YAxis
                                width={48}
                                tickCount={5}
                                domain={[0, "auto"]}
                                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                                tickLine={false}
                                axisLine={false}
                                tickFormatter={(v) =>
                                  new Intl.NumberFormat(undefined, {
                                    notation: "compact",
                                    maximumFractionDigits: 1,
                                    ...(chartMetricDef.currency
                                      ? { style: "currency", currency: "USD" }
                                      : {}),
                                  }).format(v)
                                }
                              />
                              <ChartTooltip
                                content={<MonthlyChartTooltip currency={chartMetricDef.currency} />}
                                cursor={{
                                  stroke: "var(--muted-foreground)",
                                  strokeDasharray: "3 4",
                                  strokeOpacity: 0.4,
                                }}
                              />
                              <defs>
                                {monthlyByYear.years.map((year, i) => (
                                  <linearGradient
                                    key={year}
                                    id={`${chartId}-monthly-${year}`}
                                    x1="0"
                                    y1="0"
                                    x2="0"
                                    y2="1"
                                  >
                                    <stop
                                      offset="0%"
                                      stopColor={yearColor(year, i)}
                                      stopOpacity={year === monthlyByYear.currentYear ? 0.3 : 0.12}
                                    />
                                    <stop
                                      offset="55%"
                                      stopColor={yearColor(year, i)}
                                      stopOpacity={0.09}
                                    />
                                    <stop
                                      offset="100%"
                                      stopColor={yearColor(year, i)}
                                      stopOpacity={0}
                                    />
                                  </linearGradient>
                                ))}
                              </defs>
                              {monthlyByYear.years.map((year) => (
                                <Area
                                  key={`${year}-glow`}
                                  type="monotone"
                                  dataKey={year}
                                  stroke="none"
                                  fill={`url(#${chartId}-monthly-${year})`}
                                  connectNulls={false}
                                  isAnimationActive={false}
                                  tooltipType="none"
                                  legendType="none"
                                />
                              ))}
                              {monthlyByYear.years.map((year, i) => (
                                <Line
                                  key={year}
                                  type="monotone"
                                  dataKey={year}
                                  name={year}
                                  stroke={yearColor(year, i)}
                                  strokeWidth={year === monthlyByYear.currentYear ? 3.5 : 2.25}
                                  strokeDasharray={
                                    year === monthlyByYear.currentYear ? undefined : "5 5"
                                  }
                                  dot={{ r: 3, strokeWidth: 2, fill: "var(--card)" }}
                                  activeDot={{ r: 5, strokeWidth: 2 }}
                                  connectNulls={false}
                                  isAnimationActive={false}
                                  className={
                                    year === monthlyByYear.currentYear
                                      ? "dashboard-chart-line is-current"
                                      : "dashboard-chart-line"
                                  }
                                />
                              ))}
                              {monthlyByYear.years.map((year, index) => (
                                <Line
                                  key={`${year}-partial`}
                                  type="linear"
                                  dataKey={`${year}__mtd`}
                                  name={`${year} MTD`}
                                  strokeWidth={0}
                                  dot={{
                                    r: 6,
                                    fill: "var(--primary)",
                                    stroke: "var(--card)",
                                    strokeWidth: 2,
                                  }}
                                  activeDot={{
                                    r: 8,
                                    fill: "var(--primary)",
                                    stroke: "var(--card)",
                                    strokeWidth: 2,
                                  }}
                                  connectNulls={false}
                                  isAnimationActive={false}
                                  legendType="none"
                                  stroke={yearColor(year, index)}
                                />
                              ))}
                            </ComposedChart>
                          </ResponsiveContainer>
                        </div>
                      </>
                    )}
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      Current and incomplete historical months appear as separate partial points.
                      Their as-of dates remain in the tooltip. Gaps mark missing records; future
                      months stay blank.
                    </p>
                  </CardContent>
                </Card>
              )}

              {shows("ytd") && (
                <Card className="card-lift noise-overlay min-w-0 rounded-xl border-border bg-card panel-glow-profit">
                  <CardHeader className="p-4 pb-2 sm:p-4 sm:pb-2">
                    <CardTitle className="flex items-center gap-2 font-body text-base font-semibold">
                      <Trophy className="h-5 w-5 text-primary" />
                      Year to date
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-4 pb-4 text-sm sm:px-4 sm:pb-4">
                    <dl className="space-y-1.5">
                      <YtdRow label="Gross profit" value={formatCurrency(data.ytd.gross_profit)} />
                      <YtdRow label="Tires sold" value={formatCount(data.ytd.tires_sold)} />
                      <YtdRow label="Car count" value={formatCount(data.ytd.car_count)} />
                    </dl>
                    <p className="mt-2 text-xs leading-snug text-muted-foreground">
                      {data.ytd.basis === "cumulative-snapshot"
                        ? `From the accepted year-to-date report as of ${data.ytd.as_of}.`
                        : data.ytd.basis === "none"
                          ? "No confirmed records for this year yet."
                          : `Sum of ${data.ytd.covered_days} confirmed daily record(s) through ${data.ytd.as_of}, of ${
                              data.ytd.covered_days + data.ytd.missing_days
                            } day(s) elapsed.`}{" "}
                      Cumulative reports are never added to daily totals.
                    </p>
                    <div className="mt-3 border-t border-border/60 pt-3">
                      <p className="metric-period-label mb-1.5">
                        Same elapsed period last year · through {data.ytdComparisonAsOf}
                      </p>
                      <dl className="space-y-1.5">
                        <YtdRow
                          label="Gross profit"
                          value={formatCurrency(data.ytdLastYear.gross_profit)}
                        />
                        <YtdRow label="Cars" value={formatCount(data.ytdLastYear.car_count)} />
                      </dl>
                    </div>
                  </CardContent>
                </Card>
              )}

              <SystemSettingsPanel />
            </section>
          )}
          <TvNotificationPanel />
        </div>
      )}
    </AppShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function YtdRow({ label, value }: { label: string; value: string }) {
  const isNull = value === "Not updated" || value === "Unavailable" || value === "—";
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={`tabular-nums ${isNull ? "text-xs text-muted-foreground" : "font-semibold text-foreground"}`}
      >
        {value}
      </dd>
    </div>
  );
}

function KpiSparkline({
  trend,
  green,
}: {
  trend: ReturnType<typeof buildDashboardDailySparkline> | null;
  green: boolean;
}) {
  const enoughData = trend && trend.points.filter((point) => point.value !== null).length >= 2;
  const color = green
    ? "color-mix(in oklch, var(--secondary) 75%, var(--foreground))"
    : "var(--primary)";
  const gradientId = `sparkline-glow-${useId().replace(/:/g, "")}`;
  return (
    <div
      className="dashboard-sparkline mt-auto pt-3"
      aria-label={
        enoughData
          ? `Recent business-day trend through ${trend.through}; missing days are gaps`
          : "Daily trend unavailable: not enough confirmed business days"
      }
    >
      {enoughData ? (
        <>
          <div className="h-16" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trend.points} margin={{ top: 6, right: 4, bottom: 3, left: 4 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={0.34} />
                    <stop offset="100%" stopColor={color} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <YAxis hide domain={["dataMin", "dataMax"]} />
                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="none"
                  fill={`url(#${gradientId})`}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke={color}
                  strokeWidth={2.75}
                  dot={{ r: 2, fill: color, strokeWidth: 0 }}
                  connectNulls={false}
                  isAnimationActive={false}
                  className={`dashboard-chart-line ${green ? "is-green" : "is-current"}`}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="text-[9px] leading-tight text-muted-foreground/70">
            Recent business days · through {trend.through}
          </p>
        </>
      ) : (
        <p className="border-t border-border/40 pt-2 text-[11px] leading-tight text-muted-foreground">
          Daily trend unavailable
        </p>
      )}
    </div>
  );
}

function MonthlyChartTooltip({
  active,
  label,
  payload,
  currency,
}: {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<{
    name?: string | number;
    value?: string | number;
    color?: string;
    payload?: Record<string, string | number | null>;
  }>;
  currency: boolean;
}) {
  const visible =
    payload?.filter((entry) => typeof entry.value === "number" && Number.isFinite(entry.value)) ??
    [];
  if (!active || visible.length === 0) return null;
  const mtd = visible.find((entry) => String(entry.name).endsWith(" MTD"));
  const title = mtd
    ? `${label} ${String(mtd.name).replace(" MTD", "")} — Month to date`
    : String(label ?? "");

  return (
    <div className="rounded-xl border border-border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-elevated">
      <p className="mb-1.5 font-semibold">{title}</p>
      {visible.map((entry) => {
        const name = String(entry.name).replace(" MTD", "");
        const value = typeof entry.value === "number" ? entry.value : null;
        return (
          <p key={String(entry.name)} className="flex items-center gap-2 tabular-nums">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            {name}: {currency ? formatCurrency(value) : formatCount(value)}
            {String(entry.name).endsWith(" MTD")
              ? ` · partial${entry.payload?.[`${name}__as_of`] ? ` as of ${entry.payload[`${name}__as_of`]}` : ""}`
              : ""}
          </p>
        );
      })}
    </div>
  );
}
