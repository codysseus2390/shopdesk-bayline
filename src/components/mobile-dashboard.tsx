import { useState } from "react";
import { CarFront, CircleDashed, CircleDollarSign, Info, Wrench } from "lucide-react";
import type { useDashboard } from "@/routes/_authenticated/hub";
import { formatCount, formatCurrency } from "@/lib/metrics-math";
import { formatProductivity, productionTone, productionToneLabel } from "@/lib/productivity-math";
import "./mobile-dashboard.css";

type DashboardData = NonNullable<ReturnType<typeof useDashboard>["data"]>;
type Period = "day" | "week" | "month";
type Metric = "gross_profit" | "tires_sold" | "car_count";

function shortDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

function shopDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function MobileDashboard({
  data,
  showPreviousDay,
  showMonth,
  targetFor = () => null,
}: {
  data: DashboardData;
  showPreviousDay: boolean;
  showMonth: boolean;
  targetFor?: ((technician: string) => number | null) | undefined;
}) {
  const [period, setPeriod] = useState<Period>("month");
  const periods = [
    ...(showPreviousDay ? [{ key: "day" as const, label: "Prev day" }] : []),
    { key: "week" as const, label: "This week" },
    ...(showMonth ? [{ key: "month" as const, label: "Month" }] : []),
  ];
  const selected = periods.some((option) => option.key === period)
    ? period
    : (periods[0]?.key ?? "week");
  const periodLabel =
    selected === "day"
      ? `Previous day · ${shortDate(data.previousDay)}`
      : selected === "week"
        ? "This week"
        : "Month to date";
  const values =
    selected === "day" ? data.previousDayRow : selected === "week" ? data.week : data.mtd;
  const metric = (key: Metric) => values?.[key] ?? null;
  const mechanics = data.mechanics?.[selected === "day" ? "previous_day" : selected] ?? {};
  const freshness =
    selected === "month" && showMonth
      ? data.mtd.basis === "cumulative-snapshot" && data.mtd.stale
        ? {
            title: data.mtd.as_of
              ? `Reports through ${shortDate(data.mtd.as_of)} · ${data.mtd.days_behind} ${data.mtd.days_behind === 1 ? "day" : "days"} behind`
              : "Month-to-date report is incomplete",
            detail: "Coverage incomplete.",
          }
        : data.mtd.basis === "none"
          ? { title: "No confirmed records this month", detail: "Missing values stay unreported." }
          : data.mtd.missing_days > 0
            ? {
                title: `${data.mtd.missing_days} ${data.mtd.missing_days === 1 ? "day" : "days"} missing this month`,
                detail: "Totals reflect confirmed records only.",
              }
            : null
      : selected === "day" && !data.previousDayRow
        ? { title: "No confirmed previous-day entry", detail: "Nothing is assumed to be zero." }
        : null;

  const comparison =
    selected === "day"
      ? []
      : selected === "week"
        ? [{ label: "Previous week", value: data.previousWeek.gross_profit }]
        : [
            { label: "This week", value: data.week.gross_profit },
            { label: "Prev week", value: data.previousWeek.gross_profit },
          ];

  return (
    <div className="mobile-pulse md:hidden">
      <div className="mobile-pulse-heading">
        <h1>Shop pulse</h1>
        <p>{shopDate(data.today)}</p>
      </div>

      <div className="mobile-pulse-periods" role="group" aria-label="Dashboard period">
        {periods.map((option) => (
          <button
            key={option.key}
            type="button"
            aria-pressed={selected === option.key}
            className={selected === option.key ? "is-selected" : ""}
            onClick={() => setPeriod(option.key)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {freshness && (
        <div className="mobile-pulse-freshness" role="status">
          <Info aria-hidden="true" />
          <p>
            <strong>{freshness.title}</strong>
            <span>{freshness.detail}</span>
          </p>
        </div>
      )}

      <section className="mobile-pulse-profit" aria-label={`Gross profit, ${periodLabel}`}>
        <div className="mobile-pulse-profit-top">
          <div className="mobile-pulse-metric-label">
            <span className="mobile-pulse-icon is-green">
              <CircleDollarSign aria-hidden="true" />
            </span>
            <span>
              <strong>Gross profit</strong>
              <small>{periodLabel}</small>
            </span>
          </div>
          <p className={metric("gross_profit") === null ? "is-missing" : ""}>
            {formatCurrency(metric("gross_profit"))}
          </p>
        </div>
        {comparison.length > 0 && (
          <div className="mobile-pulse-comparison">
            {comparison.map((item) => (
              <span key={item.label}>
                <small>{item.label}</small>
                <strong>{formatCurrency(item.value)}</strong>
              </span>
            ))}
          </div>
        )}
      </section>

      <div className="mobile-pulse-pair">
        <section className="mobile-pulse-small-metric" aria-label={`Tires sold, ${periodLabel}`}>
          <span className="mobile-pulse-icon is-orange">
            <CircleDashed aria-hidden="true" />
          </span>
          <p>
            Tires sold <small>{periodLabel}</small>
          </p>
          <strong className={metric("tires_sold") === null ? "is-missing" : ""}>
            {formatCount(metric("tires_sold"))}
          </strong>
        </section>
        <section className="mobile-pulse-small-metric" aria-label={`Car count, ${periodLabel}`}>
          <span className="mobile-pulse-icon is-green">
            <CarFront aria-hidden="true" />
          </span>
          <p>
            Car count <small>{periodLabel}</small>
          </p>
          <strong className={metric("car_count") === null ? "is-missing" : ""}>
            {formatCount(metric("car_count"))}
          </strong>
        </section>
      </div>

      <section
        className="mobile-pulse-mechanics"
        aria-label={`Mechanic productivity, ${periodLabel}`}
      >
        <div className="mobile-pulse-section-title">
          <span className="mobile-pulse-icon is-orange">
            <Wrench aria-hidden="true" />
          </span>
          <span>
            <strong>Mechanic productivity</strong>
            <small>Production % · {periodLabel}</small>
          </span>
        </div>
        {data.productivity_visible === false ? (
          <p className="mobile-pulse-empty">Productivity is restricted for your role.</p>
        ) : !data.mechanics || data.mechanics.names.length === 0 ? (
          <p className="mobile-pulse-empty">No mechanic production recorded yet.</p>
        ) : (
          <div className="mobile-pulse-mechanic-list">
            {data.mechanics.names.map((name) => {
              const value = mechanics[name] ?? null;
              const tone = productionTone(value, targetFor(name));
              const toneLabel = productionToneLabel(tone);
              return (
                <div key={name} className="mobile-pulse-mechanic">
                  <span title={name}>{name}</span>
                  <div className="mobile-pulse-track" aria-hidden="true">
                    {value !== null && Number.isFinite(value) && (
                      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
                    )}
                  </div>
                  <strong
                    className={
                      tone === "met" ? "production-met" : tone === "low" ? "production-low" : ""
                    }
                    title={toneLabel}
                  >
                    {formatProductivity(value)}
                    {toneLabel ? <span className="sr-only">, {toneLabel}</span> : null}
                  </strong>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
