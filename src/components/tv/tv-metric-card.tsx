import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { goalProgress, type WeekTrend } from "@/lib/tv-display";
import { Glyph, Watermark } from "./tv-marks";

export type TvPeriodValue = {
  label: string;
  hint?: string;
  value: string;
  empty: boolean;
};

export type TvGoal = {
  actual: number | null;
  goal: number | null;
  goalLabel: string;
};

const GLYPH = {
  "Gross profit": "profit",
  "Tires sold": "tire",
  "Car count": "car",
} as const;

const MARK = {
  "Gross profit": "gauge",
  "Tires sold": "tire",
  "Car count": "car",
} as const;

function HeroFigure({
  value,
  currency,
  empty,
}: {
  value: string;
  currency: boolean;
  empty: boolean;
}) {
  if (empty) {
    return (
      <p className="tvx-hero tvx-hero-empty">
        — <span>Awaiting shop numbers</span>
      </p>
    );
  }
  if (currency && value.startsWith("$")) {
    return (
      <p className="tvx-hero">
        <span className="curr">$</span>
        {value.slice(1)}
      </p>
    );
  }
  if (currency && value.startsWith("-$")) {
    return (
      <p className="tvx-hero">
        −<span className="curr">$</span>
        {value.slice(2)}
      </p>
    );
  }
  return <p className="tvx-hero">{value}</p>;
}

/**
 * One shop-numbers card. The month-to-date figure is the hero. The goal bar
 * renders only when this shop has a saved goal for the metric.
 */
export function TvMetricCard({
  label,
  accent = "green",
  month,
  periods,
  goal,
  trend,
  currency = false,
  className,
}: {
  label: string;
  accent?: "green" | "orange";
  month: TvPeriodValue;
  periods: TvPeriodValue[];
  goal: TvGoal;
  trend: WeekTrend | null;
  currency?: boolean;
  className?: string;
}) {
  const progress = goalProgress(goal.actual, goal.goal);
  const glyph = GLYPH[label as keyof typeof GLYPH] ?? "profit";
  const mark = MARK[label as keyof typeof MARK] ?? "gauge";
  return (
    <section className={cn("tvx-card", accent, className)} aria-label={label}>
      <div className="tvx-watermark" aria-hidden="true">
        <Watermark name={mark} />
      </div>
      <div className="tvx-card-head">
        <div className="tvx-glyph">
          <Glyph name={glyph} tone={accent} />
        </div>
        <h2 className="tvx-card-title">{label}</h2>
      </div>
      <div className="tvx-kpi">
        <p className="tvx-kicker">{month.label}</p>
        <div className="tvx-hero-row">
          <HeroFigure value={month.value} currency={currency} empty={month.empty} />
          {trend && (
            <div className="tvx-trend">
              <span className={cn("tvx-chip", trend.direction === "down" ? "down" : "up")}>
                {trend.direction === "flat" ? (
                  <span>0%</span>
                ) : (
                  <>
                    <span className="arrow" aria-hidden="true">
                      {trend.direction === "down" ? "▼" : "▲"}
                    </span>
                    {trend.percent}%
                  </>
                )}
              </span>
              <span className="hint">vs last week</span>
            </div>
          )}
        </div>
        {progress && (
          <div className="tvx-progress">
            <div
              className="tvx-bar"
              aria-hidden="true"
              style={{ "--pct": `${progress.width}%` } as CSSProperties}
            >
              <i />
            </div>
            <div className="tvx-prog-label">
              <b>{progress.percent}%</b> of {goal.goalLabel} goal
            </div>
          </div>
        )}
        <div className="tvx-stats">
          {periods.map((period) => (
            <div key={period.label} className="tvx-stat">
              <div className="lbl">
                {period.label}
                {period.hint && <span className="hint"> {period.hint}</span>}
              </div>
              <div className={cn("val", period.empty && "is-empty")}>
                {period.empty ? "—" : period.value}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
