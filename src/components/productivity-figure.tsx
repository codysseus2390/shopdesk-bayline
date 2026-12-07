import { cn } from "@/lib/utils";
import { formatProductivity, productionTone, productionToneLabel } from "@/lib/productivity-math";

export function ProductivityFigure({
  value,
  target,
  emphasis = false,
  className,
}: {
  value: number | null | undefined;
  target: number | null | undefined;
  emphasis?: boolean;
  className?: string;
}) {
  const missing = value === null || value === undefined || !Number.isFinite(value);
  const tone = productionTone(value, target);
  const label = productionToneLabel(tone);
  return (
    <span
      className={cn(
        "productivity-value text-right font-display font-bold tabular-nums",
        emphasis && "font-extrabold",
        missing
          ? "productivity-missing"
          : tone === "met"
            ? "production-met"
            : tone === "low"
              ? "production-low"
              : "text-foreground",
        className,
      )}
      title={label}
    >
      {formatProductivity(value ?? null)}
      {label ? <span className="sr-only">, {label}</span> : null}
    </span>
  );
}
