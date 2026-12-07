/**
 * Server-only builder for the Numbers report. One source of truth shared by the
 * Numbers page server functions and Hank's read tool — no second set of numbers.
 */
import {
  NUMBER_METRICS,
  aggregatePeriod,
  buildReportRow,
  comparablePeriodField,
  completePeriodField,
  type PeriodMetricKey,
  goalFor,
  previousYearPeriod,
  previousYearCutoff,
  resolvedGoalRule,
  productivityMetric,
  resolvePeriod,
  type GoalRules,
  type NumbersRow,
  type PeriodKind,
  type PeriodRange,
  type ReportRow,
} from "./numbers-math";
import { shopToday } from "./metrics-math";
import { readMechanicRoster } from "./mechanic-roster";
import {
  normalizeTechnicianIdentity,
  canonicalMechanicName,
  reportIncludesArchivedMechanic,
} from "./mechanics";
import {
  overallProductivity,
  SHOP_PRODUCTIVITY_TECHNICIAN,
  type ProductivityInput,
} from "./productivity-math";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };

export interface ShopRef {
  shopId: string;
  role: string;
  timezone: string;
  name: string;
}

export async function resolveShop(supabase: unknown, userId: string): Promise<ShopRef> {
  const sb = supabase as Supa;
  const { data } = await sb
    .from("shop_members")
    .select("shop_id, role, status, shops(id, name, timezone)")
    .eq("user_id", userId)
    .eq("status", "approved")
    .maybeSingle();
  if (!data?.shop_id) throw new Error("You do not have access to a shop yet.");
  return {
    shopId: data.shop_id as string,
    role: data.role as string,
    timezone: (data.shops?.timezone as string) ?? "America/Chicago",
    name: (data.shops?.name as string) ?? "Bayline",
  };
}

/** A deliberate permission restriction is distinct from a failed or empty data read. */
export async function loadDashboardProductivity(
  supabase: unknown,
  shopId: string,
  from: string,
  to: string,
): Promise<{ data: ProductivityInput[]; visible: boolean; error: null }> {
  const sb = supabase as Supa;
  const capability = await sb.rpc("can_view_dashboard_productivity", { p_shop_id: shopId });
  if (capability.error || typeof capability.data !== "boolean")
    throw new Error("Could not load productivity permission. Try again.");
  if (!capability.data) return { data: [], visible: false, error: null };
  const result = await sb.rpc("get_dashboard_productivity", {
    p_shop_id: shopId,
    p_start_date: from,
    p_end_date: to,
  });
  if (result.error) throw new Error("Could not load productivity records. Try again.");
  return { data: (result.data ?? []) as ProductivityInput[], visible: true, error: null };
}

/** Period value for one technician: a saved period correction wins, else the average of daily entries. */
export function productivityValue(
  rows: ProductivityInput[],
  range: { from: string; to: string; kind: PeriodKind | "daily" },
  technician: string,
  upTo?: string,
): number | null {
  const boundary = upTo && upTo < range.to ? upTo : range.to;
  const inRange = rows.filter(
    (r) =>
      normalizeTechnicianIdentity(r.technician) === normalizeTechnicianIdentity(technician) &&
      r.business_date >= range.from &&
      r.business_date <= boundary,
  );
  const override = inRange
    .filter((r) => r.period_scope === range.kind && r.productivity_pct !== null)
    .sort((a, b) => (a.business_date < b.business_date ? 1 : -1))[0];
  if (override) return Number(override.productivity_pct);
  const daily = inRange.filter((r) => !r.period_scope && r.productivity_pct !== null);
  if (daily.length === 0) return null;
  return daily.reduce((sum, r) => sum + Number(r.productivity_pct), 0) / daily.length;
}

/** A known stale period override cannot stand in for the whole comparison window. */
export function comparisonProductivity(
  rows: ProductivityInput[],
  range: PeriodRange,
  technician: string,
  upTo: string,
): number | null {
  const boundary = upTo < range.to ? upTo : range.to;
  const override = rows
    .filter(
      (row) =>
        normalizeTechnicianIdentity(row.technician) === normalizeTechnicianIdentity(technician) &&
        row.business_date >= range.from &&
        row.business_date <= boundary &&
        row.period_scope === range.kind &&
        row.productivity_pct !== null,
    )
    .sort((a, b) => b.business_date.localeCompare(a.business_date))[0];
  if (override && override.business_date !== boundary) return null;
  return normalizeTechnicianIdentity(technician) === SHOP_PRODUCTIVITY_TECHNICIAN
    ? overallProductivity(rows, range, range.kind, upTo)
    : productivityValue(rows, range, technician, upTo);
}

export interface NumbersReport {
  kind: PeriodKind;
  range: PeriodRange;
  previousRange: PeriodRange;
  shopToday: string;
  basis: string;
  as_of: string | null;
  covered_days: number;
  complete: boolean;
  incomplete_months: string[];
  comparison_as_of: string;
  comparison_note: string;
  coverage_note: string | null;
  productivity_visible: boolean;
  rows: ReportRow[];
  technicians: string[];
  /** Active names offered in number-entry pickers. Report rows may also include archived history. */
  entry_technicians: string[];
  goal_rules: GoalRules;
  corrections: {
    id: string;
    business_date: string;
    field: string;
    previous_value: string | null;
    new_value: string | null;
    corrected_at: string;
    note: string | null;
  }[];
}

export async function buildNumbersReport(
  supabase: unknown,
  shop: ShopRef,
  kind: PeriodKind,
  anchor?: string,
): Promise<NumbersReport> {
  const sb = supabase as Supa;
  const today = shopToday(shop.timezone);
  const range = resolvePeriod(kind, anchor && /^\d{4}-\d{2}-\d{2}$/.test(anchor) ? anchor : today);
  const prev = previousYearPeriod(range);

  const reads = await Promise.all([
    sb
      .from("shop_settings")
      .select("targets, goal_rules, technician_goals")
      .eq("shop_id", shop.shopId)
      .maybeSingle(),
    sb
      .from("metric_snapshots")
      .select("business_date, scope, sales, gross_profit, tires_sold, car_count, created_at")
      .eq("is_current", true)
      .eq("shop_id", shop.shopId)
      .gte("business_date", prev.from)
      .lte("business_date", range.to),
    loadDashboardProductivity(sb, shop.shopId, prev.from, range.to),
    readMechanicRoster(sb, shop.shopId).then((data) => ({ data, error: null })),
    sb
      .from("metric_corrections")
      .select("id, business_date, field, previous_value, new_value, corrected_at, note")
      .eq("shop_id", shop.shopId)
      .gte("business_date", range.from)
      .lte("business_date", range.to)
      .order("corrected_at", { ascending: false })
      .limit(50),
  ]);
  const labels = [
    "Numbers settings",
    "metric records",
    "productivity records",
    "mechanics",
    "correction history",
  ];
  for (let index = 0; index < reads.length; index++) {
    if (reads[index].error) throw new Error(`Could not load ${labels[index]}. Try again.`);
  }
  const [settings, metricRows, prodRows, rosterRows, corrections] = reads.map(
    (result) => result.data,
  );
  const archivedMechanics = new Set(
    ((rosterRows ?? []) as { name?: string; archived_at?: string | null }[])
      .filter((row) => row.archived_at)
      .map((row) => normalizeTechnicianIdentity(row.name ?? "")),
  );

  const rows = (metricRows ?? []) as NumbersRow[];
  const productivityVisible = reads[2].visible as boolean;
  const productivity = (prodRows ?? []) as ProductivityInput[];
  const goalRules = Object.fromEntries(
    Object.entries((settings?.goal_rules ?? {}) as GoalRules).filter(
      ([key]) =>
        productivityVisible ||
        (key !== "mechanic_productivity" && !key.startsWith("productivity:")),
    ),
  ) as GoalRules;
  const legacyTargets = (settings?.targets ?? {}) as Record<string, number | null>;

  const actuals = aggregatePeriod(rows, range, today);
  const previousCutoff = previousYearCutoff(range, today);
  const previous = aggregatePeriod(rows, prev, previousCutoff);
  // Goals describe the whole selected period; elapsed-window YoY does not redefine them.
  const previousGoalBasis = aggregatePeriod(rows, prev, prev.to);
  const changedFields = new Set<string>((corrections ?? []).map((c: { field: string }) => c.field));
  const isAdjusted = (key: string) => {
    if (changedFields.has(key)) return true;
    const identities =
      key === "mechanic_productivity"
        ? [SHOP_PRODUCTIVITY_TECHNICIAN, "__shop__", "__overall__"]
        : key.startsWith("productivity:")
          ? [normalizeTechnicianIdentity(key.slice("productivity:".length))]
          : [];
    return [...changedFields].some((field) => {
      if (!field.startsWith("productivity:")) return false;
      const detail = field.slice("productivity:".length);
      const separator = detail.lastIndexOf(":");
      const technician =
        separator >= 0 &&
        ["productivity_pct", "hours_billed", "hours_worked", "cars", "note"].includes(
          detail.slice(separator + 1),
        )
          ? detail.slice(0, separator)
          : detail;
      return identities.includes(normalizeTechnicianIdentity(technician));
    });
  };

  const technicianLabels = new Map<string, string>();
  const addTechnician = (name: string, definedGoalLabel = false) => {
    const identity = normalizeTechnicianIdentity(name);
    if (!identity || identity === SHOP_PRODUCTIVITY_TECHNICIAN || technicianLabels.has(identity))
      return;
    if (!reportIncludesArchivedMechanic(kind) && archivedMechanics.has(identity)) return;
    technicianLabels.set(
      identity,
      definedGoalLabel ? name.trim() : (canonicalMechanicName(name) ?? name.trim()),
    );
  };
  if (productivityVisible) {
    for (const goal of (settings?.technician_goals ?? []) as { technician: string }[])
      addTechnician(goal.technician, true);
    for (const row of productivity) addTechnician(row.technician);
  }
  const technicians = [...technicianLabels.values()].sort();
  const entryTechnicians = technicians.filter(
    (name) => !archivedMechanics.has(normalizeTechnicianIdentity(name)),
  );
  // Report-only key reconciliation keeps goal forms aligned with their displayed identity.
  for (const technician of technicians) {
    const key = `productivity:${technician}`;
    const matchingKeys = Object.keys(goalRules).filter(
      (candidate) =>
        candidate.startsWith("productivity:") &&
        normalizeTechnicianIdentity(candidate.slice("productivity:".length)) ===
          normalizeTechnicianIdentity(technician),
    );
    const ruleKey = Object.hasOwn(goalRules, key) ? key : matchingKeys[0];
    const rule = ruleKey === undefined ? undefined : goalRules[ruleKey];
    for (const oldKey of matchingKeys) delete goalRules[oldKey];
    if (rule !== undefined) goalRules[key] = rule;
  }

  const mechanicActual = overallProductivity(productivity, range, kind, today);
  const mechanicPrevious =
    comparisonProductivity(productivity, range, SHOP_PRODUCTIVITY_TECHNICIAN, today) === null
      ? null
      : comparisonProductivity(productivity, prev, SHOP_PRODUCTIVITY_TECHNICIAN, previousCutoff);

  const report: ReportRow[] = [];
  for (const def of NUMBER_METRICS) {
    if (!productivityVisible && def.key === "mechanic_productivity") continue;
    const actual =
      def.key === "mechanic_productivity"
        ? mechanicActual
        : (actuals[def.key as keyof typeof actuals] as number | null);
    const previousValue =
      def.key === "mechanic_productivity"
        ? mechanicPrevious
        : comparablePeriodField(actuals, previous, def.key as PeriodMetricKey);
    const rule = resolvedGoalRule(def.key, goalRules, legacyTargets);
    const goalPrevious =
      def.key === "mechanic_productivity"
        ? comparisonProductivity(productivity, prev, SHOP_PRODUCTIVITY_TECHNICIAN, prev.to)
        : completePeriodField(previousGoalBasis, def.key as PeriodMetricKey);
    report.push(
      buildReportRow(
        def,
        actual,
        goalFor(def, rule, range, goalPrevious),
        previousValue,
        isAdjusted(def.key),
      ),
    );
  }
  for (const technician of technicians) {
    const def = productivityMetric(technician);
    const actual = productivityValue(productivity, range, technician, today);
    const previousValue =
      comparisonProductivity(productivity, range, technician, today) === null
        ? null
        : comparisonProductivity(productivity, prev, technician, previousCutoff);
    report.push(
      buildReportRow(
        def,
        actual,
        goalFor(
          def,
          goalRules[def.key],
          range,
          comparisonProductivity(productivity, prev, technician, prev.to),
        ),
        previousValue,
        isAdjusted(def.key),
      ),
    );
  }

  return {
    kind,
    range,
    productivity_visible: productivityVisible,
    previousRange: prev,
    shopToday: today,
    basis: actuals.basis,
    as_of: actuals.as_of,
    covered_days: actuals.covered_days,
    complete: actuals.complete,
    incomplete_months: actuals.incomplete_months,
    comparison_as_of: previousCutoff,
    coverage_note:
      Object.entries(actuals.coverage)
        .filter(([, coverage]) => coverage.records_missing_value > 0)
        .map(
          ([field, coverage]) =>
            `${field.replaceAll("_", " ")} missing from ${coverage.records_missing_value} of ${actuals.covered_days} selected record(s)`,
        )
        .join("; ") || null,
    comparison_note: `Same elapsed window through ${today < range.to ? today : range.to}, compared with ${previousCutoff}. Incomplete comparisons stay blank.`,
    rows: report,
    technicians,
    entry_technicians: entryTechnicians,
    goal_rules: goalRules,
    corrections: ((corrections ?? []) as NumbersReport["corrections"]).filter(
      (correction) =>
        productivityVisible ||
        (correction.field !== "mechanic_productivity" &&
          !correction.field.startsWith("productivity:")),
    ),
  };
}
