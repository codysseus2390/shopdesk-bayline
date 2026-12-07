import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { formatProductivity } from "@/lib/productivity-math";
import { productivityBand } from "@/lib/tv-display";
import type { useDashboard } from "@/routes/_authenticated/hub";
import { Glyph, Watermark } from "./tv-marks";

type DashboardData = NonNullable<ReturnType<typeof useDashboard>["data"]>;
/** Exactly the shape the dashboard query already returns for mechanics. */
export type TvMechanics = DashboardData["mechanics"];

function Figure({ value }: { value: number | null | undefined }) {
  const band = productivityBand(value);
  const tone = band === "good" ? "above 50% goal" : band === "bad" ? "below 50% goal" : null;
  return (
    <div className={cn("tvx-pct", band)}>
      {formatProductivity(value ?? null)}
      {tone ? <span className="sr-only">{tone}</span> : null}
    </div>
  );
}

/**
 * Per-mechanic productivity. Color is the 50% line: green at or above, red below.
 * Archived mechanics are already omitted by the dashboard roster.
 */
export function TvProductivityCard({
  mechanics,
  restricted = false,
  className,
}: {
  mechanics: TvMechanics | undefined;
  restricted?: boolean;
  className?: string;
}) {
  const names = mechanics?.names ?? [];

  return (
    <section
      className={cn("tvx-card green tvx-mech-card", className)}
      aria-label="Mechanic productivity"
    >
      <div className="tvx-watermark wm-mech" aria-hidden="true">
        <Watermark name="wrench" />
      </div>
      <div className="tvx-card-head">
        <div className="tvx-glyph">
          <Glyph name="wrench" tone="green" />
        </div>
        <h2 className="tvx-card-title">Mechanic productivity</h2>
      </div>

      {restricted ? (
        <p className="tvx-mech-note">Productivity is restricted for your role.</p>
      ) : (
        <div className="tvx-mech">
          <div className="tvx-mech-cols">
            <span>Mechanic</span>
            <span>Prev</span>
            <span>Week</span>
            <span>Month</span>
          </div>
          <div
            className="tvx-mech-rows"
            style={{ gridTemplateRows: `repeat(${Math.max(names.length, 1)}, minmax(0, 1fr))` }}
          >
            {names.length === 0 && <p className="tvx-mech-note">Awaiting shop numbers</p>}
            {names.map((name) => {
              const month = mechanics?.month[name] ?? null;
              const band = productivityBand(month);
              const width =
                month === null || !Number.isFinite(month) ? 0 : Math.min(100, Math.max(0, month));
              return (
                <div key={name} className="tvx-mrow">
                  <div className="name">{name}</div>
                  <Figure value={mechanics?.previous_day[name] ?? null} />
                  <Figure value={mechanics?.week[name] ?? null} />
                  <div className="tvx-month-cell">
                    <Figure value={month} />
                    {band !== "missing" && (
                      <div
                        className={cn("tvx-mbar", band)}
                        aria-hidden="true"
                        style={{ "--pct": `${width}%` } as CSSProperties}
                      >
                        <i />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
