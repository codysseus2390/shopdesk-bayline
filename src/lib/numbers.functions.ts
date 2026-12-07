import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { PermissionKey } from "@/lib/permissions";

import {
  mechanicEntryInput,
  mechanicEntryActions,
  numbersCorrectionInput,
  numbersCorrectionActions,
} from "./metric-entry";

const periodInput = z.object({
  kind: z.enum(["weekly", "monthly", "yearly"]),
  anchor: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const mechanicDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const mechanicPeriodInput = z.object({ previous_day: mechanicDate, period_anchor: mechanicDate });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = { from: (t: string) => any; rpc: (fn: string, args?: Record<string, unknown>) => any };

async function requirePermission(supabase: unknown, userId: string, permission: PermissionKey) {
  const { requireShopPermission } = await import("./access.server");
  return requireShopPermission(supabase, userId, permission);
}

/** Load the three percentage rows used by the mechanic production entry form. */
export const getMechanicProductivityEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => mechanicPeriodInput.parse(input))
  .handler(async ({ data, context }) => {
    const shop = await requirePermission(
      context.supabase,
      context.userId,
      "edit_dashboard_numbers",
    );
    const { loadMechanicEntryRows } = await import("./mechanic-entry.server");
    return loadMechanicEntryRows(
      context.supabase,
      shop.shopId,
      data.previous_day,
      data.period_anchor,
    );
  });

/** Review explicit mechanic changes without wiping other periods or fields. */
export const prepareMechanicProductivityEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => mechanicEntryInput.parse(input))
  .handler(async ({ data, context }) => {
    const shop = await requirePermission(
      context.supabase,
      context.userId,
      "edit_dashboard_numbers",
    );
    const { prepareMetricActions, requireMetricProductivityAccess } =
      await import("./metric-write.server");
    await requireMetricProductivityAccess(context.supabase, shop.shopId);
    const { readMechanicRoster } = await import("./mechanic-roster");
    const { dashboardMechanicNames, normalizeTechnicianIdentity } = await import("./mechanics");
    const active = new Set(
      dashboardMechanicNames(await readMechanicRoster(context.supabase, shop.shopId)).map(
        normalizeTechnicianIdentity,
      ),
    );
    if (data.entries.some((entry) => !active.has(normalizeTechnicianIdentity(entry.technician))))
      throw new Error("That mechanic is not on the active roster.");
    return prepareMetricActions(
      context.supabase,
      shop.shopId,
      mechanicEntryActions(data),
      data.requestId,
    );
  });

export const saveMechanicProductivityEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(() => {
    throw new Error("Review the current mechanic numbers before saving.");
  });

/** The full report for one period: actual, goal, variance, previous year, year-over-year. */
export const getNumbersReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => periodInput.parse(input))
  .handler(async ({ data, context }) => {
    const { buildNumbersReport, resolveShop } = await import("./numbers.server");
    const shop = await resolveShop(context.supabase, context.userId);
    const report = await buildNumbersReport(context.supabase, shop, data.kind, data.anchor);
    return { ...report, shop: { name: shop.name, timezone: shop.timezone, role: shop.role } };
  });

/** Review a checked patch of the authoritative period values. */
export const prepareNumbersCorrection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => numbersCorrectionInput.parse(input))
  .handler(async ({ data, context }) => {
    const shop = await requirePermission(
      context.supabase,
      context.userId,
      "edit_dashboard_numbers",
    );
    const { shopToday } = await import("./metrics-math");
    const { prepareMetricActions, requireMetricProductivityAccess } =
      await import("./metric-write.server");
    if (data.mechanic_productivity !== undefined || data.productivity?.length)
      await requireMetricProductivityAccess(context.supabase, shop.shopId);
    return prepareMetricActions(
      context.supabase,
      shop.shopId,
      numbersCorrectionActions(data, shopToday(shop.timezone)),
      data.requestId,
    );
  });

export const saveNumbersCorrection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(() => {
    throw new Error("Review the current period numbers before saving.");
  });

/** Goal rules per metric: a fixed target or growth over the same period last year. */
export const saveNumbersGoals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        goal_rules: z.record(
          z.string().max(140),
          z.object({
            method: z.enum(["fixed", "growth"]),
            monthly: z.number().nullable().optional(),
            yearly: z.number().nullable().optional(),
            growth_pct: z.number().nullable().optional(),
          }),
        ),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const shop = await requirePermission(context.supabase, context.userId, "change_settings");
    const sb = context.supabase as unknown as Supa;
    const { error } = await sb.from("shop_settings").upsert(
      {
        shop_id: shop.shopId,
        goal_rules: data.goal_rules,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "shop_id" },
    );
    if (error) throw new Error(error.message);
    await sb.rpc("log_audit_event", {
      p_action: "numbers_goals_saved",
      p_target: "shop_settings.goal_rules",
      p_detail: { metrics: Object.keys(data.goal_rules).length },
    });
    return { ok: true };
  });
