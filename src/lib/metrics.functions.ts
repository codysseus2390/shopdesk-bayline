import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { metricEntryInput, metricEntryActions } from "./metric-entry";
import { z } from "zod";
import {
  monthToDate,
  shopToday,
  yearToDate,
  type MetricRow,
  type PeriodTotals,
} from "./metrics-math";
import {
  aggregatePeriod,
  addDays,
  resolvePeriod,
  shiftPeriod,
  previousYearPeriod,
  previousYearCutoff,
  type NumbersRow,
  type PeriodValues,
} from "./numbers-math";
import { buildNumbersReport, loadDashboardProductivity, productivityValue } from "./numbers.server";
import { dashboardWeekFromReport, previousBusinessDay } from "./dashboard-week";
import { overallProductivity } from "./productivity-math";
import { readMechanicRoster } from "./mechanic-roster";
import { dashboardMechanicNames } from "./mechanics";

type MonthTotals = PeriodValues & { gp_per_car: number | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = { from: (t: string) => any; rpc: (f: string, a?: unknown) => any };

async function resolveShop(supabase: Supa, userId: string) {
  const { data } = await supabase
    .from("shop_members")
    .select("shop_id, role, shops(id, name, timezone)")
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

/** Freeze the authoritative stored values before offering a manual confirmation. */
export const prepareMetricEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => metricEntryInput.parse(input))
  .handler(async ({ data, context }) => {
    const { requireMetricWriteShop, prepareMetricActions } = await import("./metric-write.server");
    const shop = await requireMetricWriteShop(context.supabase, context.userId);
    return prepareMetricActions(
      context.supabase,
      shop.shopId,
      metricEntryActions(data),
      data.requestId,
    );
  });

/** Legacy clients must review again; an unconditional save is no longer supported. */
export const saveMetricEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(() => {
    throw new Error("Review the current numbers before saving.");
  });

export const getDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const shop = await resolveShop(supabase as unknown as Supa, userId);
    const today = shopToday(shop.timezone);
    const year = today.slice(0, 4);
    const monthPrefix = today.slice(0, 7);

    const [{ data: rows, error }, productivityRead] = await Promise.all([
      supabase
        .from("metric_snapshots")
        .select(
          "id, business_date, scope, sales, gross_profit, tires_sold, car_count, source, created_at, flags, note",
        )
        .eq("is_current", true)
        .eq("shop_id", shop.shopId)
        .gte("business_date", `${Number(year) - 1}-01-01`)
        .order("business_date", { ascending: true }),
      loadDashboardProductivity(supabase, shop.shopId, `${Number(year) - 1}-01-01`, today),
    ]);
    if (error) throw new Error(error.message);

    const all = (rows ?? []) as (MetricRow & { created_at: string; source: string })[];
    // Nothing dated after the shop's current business day counts toward current results.
    const current = all.filter((r) => r.business_date <= today);
    const todayRow = current.find((r) => r.business_date === today && r.scope === "daily") ?? null;
    const previousDay = previousBusinessDay(today);
    const priorBusinessDay = previousBusinessDay(previousDay);
    const previousDayRow =
      current.find((r) => r.business_date === previousDay && r.scope === "daily") ?? null;
    const priorBusinessDayRow =
      current.find((r) => r.business_date === priorBusinessDay && r.scope === "daily") ?? null;
    const mtd = monthToDate(current, monthPrefix, today);
    const productivity = productivityRead.data;
    const [weekReport, monthReport] = await Promise.all([
      buildNumbersReport(supabase, shop, "weekly", today),
      buildNumbersReport(supabase, shop, "monthly", today),
    ]);
    const week = dashboardWeekFromReport(weekReport);
    const mtdProductivity =
      monthReport.rows.find((row) => row.key === "mechanic_productivity") ?? null;
    const previousDayProductivity = productivityRead.visible
      ? overallProductivity(
          productivity,
          { from: previousDay, to: previousDay },
          "daily",
          previousDay,
        )
      : null;
    const mechanicNames = dashboardMechanicNames(await readMechanicRoster(supabase, shop.shopId));
    const mechanics = productivityRead.visible
      ? {
          names: mechanicNames,
          previous_day: Object.fromEntries(
            mechanicNames.map((technician) => [
              technician,
              productivityValue(
                productivity,
                { from: previousDay, to: previousDay, kind: "daily" },
                technician,
              ),
            ]),
          ),
          week: Object.fromEntries(
            mechanicNames.map((technician) => [
              technician,
              weekReport.rows.find((row) => row.key === `productivity:${technician}`)?.actual ??
                null,
            ]),
          ),
          month: Object.fromEntries(
            mechanicNames.map((technician) => [
              technician,
              monthReport.rows.find((row) => row.key === `productivity:${technician}`)?.actual ??
                null,
            ]),
          ),
        }
      : null;

    // The chart and the Numbers page read the same accepted monthly records
    // through the shared reporting aggregation, so corrections flow to both.
    const numbersRows = current as unknown as NumbersRow[];
    const previousWeek = aggregatePeriod(
      numbersRows,
      shiftPeriod(resolvePeriod("weekly", today), -1),
      today,
    );
    const previousMonth = aggregatePeriod(
      numbersRows,
      shiftPeriod(resolvePeriod("monthly", today), -1),
      today,
    );
    const monthly: { month: string; totals: MonthTotals }[] = [];
    for (const y of [String(Number(year) - 1), year]) {
      for (let m = 1; m <= 12; m++) {
        const key = `${y}-${String(m).padStart(2, "0")}`;
        if (!current.some((r) => r.business_date.startsWith(key))) continue;
        const values = aggregatePeriod(numbersRows, resolvePeriod("monthly", `${key}-01`), today);
        monthly.push({
          month: key,
          totals: {
            ...values,
            gross_profit: values.gross_profit,
            gp_per_car:
              values.coverage.gross_profit.records_missing_value === 0 &&
              values.coverage.car_count.records_missing_value === 0 &&
              values.gross_profit !== null &&
              values.car_count !== null &&
              values.car_count > 0
                ? values.gross_profit / values.car_count
                : null,
          },
        });
      }
    }

    const ytd = yearToDate(current, year, today);
    const previousYear = previousYearPeriod(resolvePeriod("yearly", today));
    const priorCutoff = previousYearCutoff(resolvePeriod("yearly", today), today);
    const priorValues = aggregatePeriod(numbersRows, previousYear, priorCutoff);
    const currentYearValues = aggregatePeriod(numbersRows, resolvePeriod("yearly", today), today);
    const ytdLastYear = yearToDate(current, String(Number(year) - 1), today, priorCutoff);
    // A full prior-year snapshot cannot be split into an invented elapsed total.
    for (const field of ["gross_profit", "tires_sold", "car_count"] as const) {
      if (
        !currentYearValues.window_complete ||
        !priorValues.window_complete ||
        currentYearValues.coverage[field].records_missing_value > 0 ||
        priorValues.coverage[field].records_missing_value > 0
      )
        ytdLastYear[field] = null;
    }

    const lastUpdate = current.reduce<string | null>(
      (acc, r) => (acc === null || r.created_at > acc ? r.created_at : acc),
      null,
    );

    return {
      shop: { id: shop.shopId, name: shop.name, timezone: shop.timezone, role: shop.role },
      today,
      todayRow,
      previousDay,
      previousDayRow,
      priorBusinessDay,
      priorBusinessDayRow,
      productivity_visible: productivityRead.visible,
      previousDayProductivity,
      mechanics,
      week,
      previousWeek,
      previousMonth,
      dailyTrend: current
        .filter((row) => row.scope === "daily" && row.business_date >= addDays(today, -35))
        .map((row) => ({
          business_date: row.business_date,
          gross_profit: row.gross_profit,
          tires_sold: row.tires_sold,
          car_count: row.car_count,
        })),
      mtd: {
        ...mtd,
        goals: Object.fromEntries(monthReport.rows.map((row) => [row.key, row.goal])) as Record<
          string,
          number | null
        >,
        mechanic_productivity: mtdProductivity?.actual ?? null,
        mechanic_productivity_goal: mtdProductivity?.goal ?? null,
      },
      ytd,
      ytdLastYear,
      ytdComparisonAsOf: priorCutoff,
      monthly,
      lastUpdate,
      recent: current.slice(-14).reverse(),
    };
  });

export const listMetricHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { requireShopPermission } = await import("./access.server");
    const access = await requireShopPermission(supabase, userId, "view_dashboard");
    const { data: rows, error } = await supabase
      .from("metric_snapshots")
      .select(
        "id, business_date, scope, sales, gross_profit, tires_sold, car_count, source, note, flags, is_current, created_at, superseded_at, import_id",
      )
      .eq("shop_id", access.shopId)
      .gte("business_date", data.from)
      .lte("business_date", data.to)
      .order("business_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const { data: corrections, error: correctionError } = await supabase
      .from("metric_corrections")
      .select("id, business_date, scope, field, previous_value, new_value, corrected_at, note")
      .eq("shop_id", access.shopId)
      .gte("business_date", data.from)
      .lte("business_date", data.to)
      .order("corrected_at", { ascending: false });

    if (correctionError) throw new Error(correctionError.message);
    const names = new Map<string, string>();
    const importIds = [
      ...new Set((rows ?? []).flatMap((row) => (row.import_id ? [row.import_id] : []))),
    ];
    if (access.permissions.view_customer_details && importIds.length) {
      const { data: imports, error: importError } = await supabase
        .from("imports")
        .select("id, file_name")
        .eq("shop_id", access.shopId)
        .in("id", importIds);
      if (importError) throw new Error(importError.message);
      for (const imported of imports ?? []) names.set(imported.id, imported.file_name);
    }
    return {
      rows: (rows ?? []).map((row) => ({
        ...row,
        note: access.permissions.view_customer_details ? row.note : null,
        flags: access.permissions.view_customer_details ? row.flags : [],
        imports:
          row.import_id && names.has(row.import_id)
            ? { file_name: names.get(row.import_id)! }
            : null,
      })),
      corrections: (corrections ?? []).map((row) => ({
        ...row,
        note: access.permissions.view_customer_details ? row.note : null,
      })),
      canViewFiles: access.permissions.view_customer_details,
    };
  });
