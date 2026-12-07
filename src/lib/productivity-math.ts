import {
  goalFor,
  productivityMetric,
  resolvePeriod,
  type GoalRules,
  type PeriodKind,
  type PeriodRange,
} from "./numbers-math";
import { normalizeTechnicianIdentity } from "./mechanics";

export const SHOP_PRODUCTIVITY_TECHNICIAN = "__shop_overall__";

export interface ProductivityInput {
  business_date: string;
  technician: string;
  productivity_pct: number | null;
  hours_billed: number | null;
  hours_worked: number | null;
  period_scope: string | null;
  updated_at?: string;
}

/**
 * Overall shop productivity for a reporting period. An accepted shop-level
 * period value wins; otherwise total billed hours / total worked hours is used.
 * Individual percentages are never averaged.
 */
export function overallProductivity(
  rows: ProductivityInput[],
  range: Pick<PeriodRange, "from" | "to">,
  kind: PeriodKind | "daily",
  upTo?: string,
): number | null {
  const boundary = upTo && upTo < range.to ? upTo : range.to;
  const inRange = rows.filter(
    (row) => row.business_date >= range.from && row.business_date <= boundary,
  );
  const overrides = inRange
    .filter(
      (row) =>
        normalizeTechnicianIdentity(row.technician) === SHOP_PRODUCTIVITY_TECHNICIAN &&
        row.productivity_pct !== null &&
        (kind === "daily" ? !row.period_scope : row.period_scope === kind),
    )
    .sort((a, b) =>
      a.business_date === b.business_date
        ? (a.updated_at ?? "") < (b.updated_at ?? "")
          ? 1
          : -1
        : a.business_date < b.business_date
          ? 1
          : -1,
    );
  if (overrides[0]) return Number(overrides[0].productivity_pct);

  const inputs = inRange.filter(
    (row) =>
      normalizeTechnicianIdentity(row.technician) !== SHOP_PRODUCTIVITY_TECHNICIAN &&
      !row.period_scope &&
      row.hours_billed !== null &&
      row.hours_worked !== null &&
      Number.isFinite(Number(row.hours_billed)) &&
      Number.isFinite(Number(row.hours_worked)),
  );
  if (inputs.length === 0) return null;
  const billed = inputs.reduce((sum, row) => sum + Number(row.hours_billed), 0);
  const worked = inputs.reduce((sum, row) => sum + Number(row.hours_worked), 0);
  return worked > 0 ? (billed / worked) * 100 : null;
}

export function formatProductivity(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

export type ProductionTone = "met" | "low" | "neutral";

/**
 * Color is supplementary. Missing values and a missing target stay neutral so a
 * dash is never painted as a result.
 */
export function productionTone(
  value: number | null | undefined,
  target: number | null | undefined,
): ProductionTone {
  if (value === null || value === undefined || !Number.isFinite(value)) return "neutral";
  if (target === null || target === undefined || !Number.isFinite(target)) return "neutral";
  if (value >= target) return "met";
  if (value < target * 0.9) return "low";
  return "neutral";
}

export function productionToneLabel(tone: ProductionTone): string | undefined {
  if (tone === "met") return "At or above target";
  if (tone === "low") return "Below 90% of target";
  return undefined;
}

/**
 * Saved production % target for one mechanic.
 * `goal_rules` entries are `productivity:<name>` with the same fixed or growth
 * rule as the Numbers page. Productivity goals are rates (`prorate: false`), so
 * `goalFor` uses that rate for the month and the week. Growth rules stay unset
 * here because this card does not carry last year's value.
 */
export function mechanicProductivityTarget(
  technician: string,
  rules: GoalRules | null | undefined,
  anchor: string,
): number | null {
  if (!rules || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return null;
  const identity = normalizeTechnicianIdentity(technician);
  const rule = Object.entries(rules).find(([key]) => {
    if (!key.startsWith("productivity:")) return false;
    return normalizeTechnicianIdentity(key.slice("productivity:".length)) === identity;
  })?.[1];
  return goalFor(productivityMetric(technician), rule, resolvePeriod("monthly", anchor), null);
}
