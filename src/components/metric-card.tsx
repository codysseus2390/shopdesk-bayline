import { Card, CardContent } from "@/components/ui/card";
import type { ReactNode } from "react";
import { CarFront, CircleDollarSign, Gauge, CircleDashed, Wrench } from "lucide-react";

export function MetricCard({
  label,
  value,
  hint,
  size = "normal",
  appearance = "default",
  hero,
  periodLabel,
  supportingValues,
  sparkline,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
  size?: "normal" | "tv";
  appearance?: "default" | "dashboard";
  hero?: boolean;
  periodLabel?: string;
  supportingValues?: ReadonlyArray<{ label: string; value: string; hint?: string | undefined }>;
  sparkline?: ReactNode;
}) {
  const notUpdated = value === "Not updated" || value === "Unavailable" || value === "—";
  const Icon = label.toLowerCase().includes("productivity")
    ? Wrench
    : label.toLowerCase().includes("profit")
      ? CircleDollarSign
      : label.toLowerCase().includes("tire")
        ? CircleDashed
        : label.toLowerCase().includes("car count")
          ? CarFront
          : Gauge;
  const greenAccent =
    label.toLowerCase().includes("profit") || label.toLowerCase().includes("car count");
  if (appearance === "dashboard") {
    return (
      <Card
        className={`h-full min-w-0 rounded-xl border bg-card shadow-card transition-[box-shadow,transform] duration-200 hover:shadow-elevated hover:-translate-y-px ${hero ? "noise-overlay border-border panel-glow-profit" : "border-border/70"}`}
      >
        <CardContent
          className={`flex h-full flex-col ${hero ? "min-h-[14rem] p-5 sm:p-6" : "min-h-[11.5rem] p-3.5 sm:p-3.5"}`}
        >
          <div className={`flex items-center ${hero ? "gap-2.5" : "gap-1.5"}`}>
            <span
              className={`flex shrink-0 items-center justify-center rounded-full shadow-sm ${hero ? "h-13 w-13" : "h-9 w-9"} ${greenAccent ? "bg-secondary text-secondary-foreground" : "bg-primary text-primary-foreground"}`}
            >
              <Icon className={hero ? "h-6 w-6" : "h-4 w-4"} />
            </span>
            <div className="min-w-0">
              <p
                className={`font-semibold leading-tight text-foreground ${hero ? "text-base" : "text-xs"}`}
              >
                {label}
              </p>
              {periodLabel && <p className="metric-period-label mt-1">{periodLabel}</p>}
            </div>
          </div>
          <p
            className={`mt-3 break-words font-display font-bold tracking-tight tabular-nums ${notUpdated ? "text-lg text-muted-foreground" : hero ? "text-5xl leading-none text-foreground xl:text-6xl" : "text-[clamp(1.5rem,2.4vw,2.25rem)] leading-tight text-foreground"}`}
          >
            {value}
          </p>
          {hint && (
            <p
              className={`mt-1 leading-snug text-muted-foreground ${hero ? "text-[13px]" : "text-xs"}`}
            >
              {hint}
            </p>
          )}
          {supportingValues && (
            <dl
              className={`${hero ? "mt-3 flex flex-wrap gap-2" : "mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border/60 pt-1.5"}`}
            >
              {supportingValues.map((period, index) =>
                hero ? (
                  <div
                    key={period.label}
                    className="rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5"
                  >
                    <dt className="metric-period-label">{period.label}</dt>
                    <dd className="mt-0.5 text-sm font-bold leading-tight tracking-tight tabular-nums text-foreground">
                      {period.value}
                    </dd>
                    {period.hint && (
                      <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                        {period.hint}
                      </p>
                    )}
                  </div>
                ) : (
                  <div
                    key={period.label}
                    className={`${index === 0 ? "col-span-2" : ""} min-w-0 border-b border-border/40 py-1`}
                  >
                    <div>
                      <dt className="metric-period-label">{period.label}</dt>
                      <dd className="mt-0.5 break-words text-sm font-bold leading-tight tracking-tight tabular-nums text-foreground">
                        {period.value}
                      </dd>
                    </div>
                    {period.hint && (
                      <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                        {period.hint}
                      </p>
                    )}
                  </div>
                ),
              )}
            </dl>
          )}
          {sparkline}
        </CardContent>
      </Card>
    );
  }
  return (
    <Card
      className={`relative overflow-hidden border-t-[3px] shadow-card hover:shadow-elevated ${greenAccent ? "border-t-secondary" : "border-t-primary"}`}
    >
      <CardContent className={size === "tv" ? "p-8" : "min-h-40 p-5 sm:min-h-0 sm:p-6"}>
        <div className="flex items-center gap-4">
          <span
            className={`flex shrink-0 items-center justify-center rounded-full ${size === "tv" ? "h-14 w-14" : "h-12 w-12"} ${greenAccent ? "bg-secondary text-secondary-foreground" : "bg-primary text-primary-foreground"}`}
          >
            <Icon className={size === "tv" ? "h-7 w-7" : "h-5 w-5"} />
          </span>
          <p
            className={
              size === "tv"
                ? "text-xl font-semibold uppercase text-muted-foreground"
                : "text-sm font-bold uppercase text-muted-foreground"
            }
          >
            {label}
          </p>
        </div>
        <p
          className={`font-display font-bold ${
            size === "tv" ? "mt-4 text-6xl" : "mt-5 text-5xl leading-none"
          } ${notUpdated ? "text-muted-foreground" : "text-foreground"}`}
        >
          {value}
        </p>
        {hint && (
          <p
            className={
              size === "tv"
                ? "mt-3 text-lg text-muted-foreground"
                : "mt-3 text-xs leading-relaxed text-muted-foreground"
            }
          >
            {hint}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
