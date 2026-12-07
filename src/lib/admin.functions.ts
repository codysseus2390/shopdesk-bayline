import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireShopAccess, requireShopPermission } from "@/lib/access.server";
import { APP_ROLES, PERMISSIONS } from "@/lib/permissions";
import type { GoalRules } from "@/lib/numbers-math";
import { TV_ROTATION_SECONDS_MAX, TV_ROTATION_SECONDS_MIN } from "@/lib/tv-settings";

const permissionKeys = PERMISSIONS.map((p) => p.key) as [string, ...string[]];
const assignableRoles = ["manager", "staff", "display"] as const;

type Supa = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (t: string) => any;
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

async function currentMembership(
  supabase: unknown,
  userId: string,
  permission?: Parameters<typeof requireShopPermission>[2],
) {
  const access = permission
    ? await requireShopPermission(supabase, userId, permission)
    : await requireShopAccess(supabase, userId);
  return {
    shop_id: access.shopId,
    role: access.role,
    overrides: access.overrides,
    permissions: access.permissions,
  };
}

export interface ShopSettingsPayload {
  hidden_widgets: string[];
  targets: Record<string, number | null>;
  technician_goals: {
    technician: string;
    cars_per_month: number | null;
    gp_per_month: number | null;
  }[];
}

/** Everything the Settings screens need: role, overrides, dashboard settings. */
export const getAdminConfig = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await currentMembership(context.supabase, context.userId);

    const { data: settings, error: settingsError } = await sb
      .from("shop_settings")
      .select("*")
      .eq("shop_id", membership.shop_id)
      .maybeSingle();
    if (settingsError) throw new Error(settingsError.message);
    const overrides = membership.overrides;

    return {
      role: membership.role,
      shopId: membership.shop_id,
      overrides: (overrides ?? []) as { role: string; permission: string; allowed: boolean }[],
      settings: {
        hidden_widgets: (settings?.hidden_widgets ?? []) as string[],
        targets: (settings?.targets ?? {}) as Record<string, number | null>,
        goal_rules: (settings?.goal_rules ?? {}) as GoalRules,
        technician_goals: (settings?.technician_goals ??
          []) as ShopSettingsPayload["technician_goals"],
        tv_rotation_seconds: (settings?.tv_rotation_seconds ?? null) as number | null,
        updated_at: (settings?.updated_at ?? null) as string | null,
      },
    };
  });

/**
 * Permission overrides. The owner changes every switch. An admin may grant or
 * revoke Manage staff for the Staff role only while their own Manage staff
 * permission is on, and never for their own role.
 */
export const setRolePermission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        role: z.enum(assignableRoles),
        permission: z.enum(permissionKeys),
        allowed: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await currentMembership(context.supabase, context.userId);
    if (data.permission === "manage_staff" && data.role === membership.role)
      throw new Error("You cannot change your own Manage staff permission.");
    if (data.permission === "manage_staff" && data.role === "staff") {
      if (membership.role !== "owner" && membership.role !== "manager")
        throw new Error("Only the owner and admins can change the Manage staff permission.");
      if (membership.role !== "owner" && membership.permissions.manage_staff !== true)
        throw new Error("You do not have permission to perform this action.");
    } else {
      await currentMembership(context.supabase, context.userId, "manage_permissions");
    }

    const { error } = await sb.from("role_permissions").upsert(
      {
        shop_id: membership.shop_id,
        role: data.role,
        permission: data.permission,
        allowed: data.allowed,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "shop_id,role,permission" },
    );
    if (error) throw new Error(error.message);

    await sb.rpc("log_audit_event", {
      p_action: "permission_changed",
      p_target: `${data.role}:${data.permission}`,
      p_detail: { allowed: data.allowed },
    });
    return { ok: true };
  });

/** Dashboard visibility and monthly goals require effective settings permission. */
export const saveShopSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        hidden_widgets: z.array(z.string().max(60)).max(40),
        targets: z.record(z.string().max(60), z.number().nonnegative().nullable()),
        technician_goals: z
          .array(
            z.object({
              technician: z.string().min(1).max(120),
              cars_per_month: z.number().nonnegative().nullable(),
              gp_per_month: z.number().nonnegative().nullable(),
            }),
          )
          .max(60),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await currentMembership(context.supabase, context.userId, "change_settings");

    const { error } = await sb.from("shop_settings").upsert(
      {
        shop_id: membership.shop_id,
        hidden_widgets: data.hidden_widgets,
        targets: data.targets,
        technician_goals: data.technician_goals,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "shop_id" },
    );
    if (error) throw new Error(error.message);

    await sb.rpc("log_audit_event", {
      p_action: "dashboard_settings_saved",
      p_target: "shop_settings",
      p_detail: { hidden: data.hidden_widgets.length, goals: data.technician_goals.length },
    });
    return { ok: true };
  });

/** TV Mode rotation requires effective settings permission. */
export const saveTvRotationSeconds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        tv_rotation_seconds: z
          .number()
          .int()
          .min(TV_ROTATION_SECONDS_MIN)
          .max(TV_ROTATION_SECONDS_MAX),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await currentMembership(context.supabase, context.userId, "change_settings");

    const { error } = await sb.from("shop_settings").upsert(
      {
        shop_id: membership.shop_id,
        tv_rotation_seconds: data.tv_rotation_seconds,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "shop_id" },
    );
    if (error) throw new Error(error.message);

    await sb.rpc("log_audit_event", {
      p_action: "tv_settings_saved",
      p_target: "shop_settings.tv_rotation_seconds",
      p_detail: { tv_rotation_seconds: data.tv_rotation_seconds },
    });
    return { ok: true };
  });

/** Activity log of important changes. Visible to the owner and admins. */
export const listAuditEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await requireShopAccess(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("audit_events")
      .select("id, actor_email, action, target, detail, created_at")
      .eq("shop_id", access.shopId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

/** Roles that exist in the model, for the interface. */
export const KNOWN_ROLES = APP_ROLES;
