import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { can } from "./permissions";
import { readAutoflow, readAutoflowConfig } from "./autoflow.server";
import { parseAutoflowAppointments } from "./autoflow-appointments";
import {
  parseRepairOrderDescription,
  parseWorkOrderDescription,
} from "./autoflow-descriptions.server";
import { shopToday } from "./metrics-math";
import {
  DEFAULT_AUTOFLOW_SETTINGS,
  autoflowIntegrationSettingsSchema,
  inspectAutoflowWorkOrderSchema,
  type AutoflowConnectionMetadata,
  type AutoflowConnectionTest,
  type AutoflowResourceDiagnostic,
  type AutoflowSettingsResponse,
  type AutoflowWorkOrderDiagnostic,
  type SavedAutoflowSettings,
} from "./autoflow-settings";

type Client = SupabaseClient<Database>;
type Environment = Record<string, string | undefined>;

/** Only a known absent relation is compatible with the pre-migration application. */
export function isMissingAutoflowSettingsTable(error: { code?: string; message?: string }) {
  return (
    (error.code === "42P01" || error.code === "PGRST205") &&
    Boolean(error.message?.includes("autoflow_integration_settings"))
  );
}

export const savedAutoflowSettingsRowSchema = z.object({
  settings: autoflowIntegrationSettingsSchema,
  revision: z.number().int().positive(),
  updated_at: z.string().datetime({ offset: true }),
});

/** The caller authorizes shop access first; the user client additionally enforces RLS. */
export async function loadAutoflowSettings(
  supabase: Client,
  shopId: string,
): Promise<SavedAutoflowSettings> {
  const { data, error } = await supabase
    .from("autoflow_integration_settings")
    .select("settings, revision, updated_at")
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error && !isMissingAutoflowSettingsTable(error))
    throw new Error("AutoFlow preferences could not be loaded. Please try again.");
  if (!data) {
    return {
      settings: { ...DEFAULT_AUTOFLOW_SETTINGS },
      revision: 0,
      storageReady: !error,
      updatedAt: null,
    };
  }
  const parsed = savedAutoflowSettingsRowSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("Saved AutoFlow preferences are invalid. Ask an admin for help.");
  return {
    settings: parsed.data.settings,
    revision: parsed.data.revision,
    storageReady: true,
    updatedAt: parsed.data.updated_at,
  };
}

/** Re-check stored membership and overrides on every settings/diagnostic request. */
export async function requireAutoflowSettingsAccess(supabase: Client, userId: string) {
  const { data: member, error } = await supabase
    .from("shop_members")
    .select("shop_id, role, shops(timezone)")
    .eq("user_id", userId)
    .eq("status", "approved")
    .maybeSingle();
  if (error || !member) throw new Error("You do not have access to a shop yet.");
  const { data: overrides, error: permissionError } = await supabase
    .from("role_permissions")
    .select("role, permission, allowed")
    .eq("shop_id", member.shop_id);
  if (permissionError) throw new Error("Shop permissions could not be loaded.");
  if (member.role === "display" || !can(member.role, "change_settings", overrides ?? []))
    throw new Error("You do not have permission to manage the AutoFlow integration.");
  return {
    shopId: member.shop_id,
    timezone: member.shops?.timezone ?? "America/Chicago",
    canInspectWorkOrders: can(member.role, "view_customer_details", overrides ?? []),
  };
}

/** Construct only explicit public fields: never spread a provider config or environment. */
export function autoflowConnectionMetadata(
  shopId: string,
  env: Environment = process.env,
): AutoflowConnectionMetadata {
  const rawSubdomain = env["AUTOFLOW_SUBDOMAIN"]?.trim();
  const subdomain =
    rawSubdomain && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(rawSubdomain)
      ? rawSubdomain
      : null;
  const binding = z.string().uuid().safeParse(env["AUTOFLOW_SHOPDESK_SHOP_ID"]);
  const shopBound = binding.success && binding.data === shopId;
  const rawProviderId = env["AUTOFLOW_SHOP_ID"]?.trim();
  const providerShopId = rawProviderId && rawProviderId.length <= 120 ? rawProviderId : null;
  let credentialsConfigured = false;
  try {
    readAutoflowConfig(env);
    credentialsConfigured = true;
  } catch {
    /* Presence and validity are reported independently below. */
  }
  const webhookEnabled = env["AUTOFLOW_WEBHOOK_ENABLED"] === "true";
  const appointmentsEnabled = env["AUTOFLOW_APPOINTMENTS_ENABLED"] === "true";
  const webhookSecurityConfigured = Boolean(env["AUTOFLOW_WEBHOOK_SECURITY_KEY"]?.trim());
  return {
    // Another shop must not see deployment provider identifiers.
    subdomain: shopBound ? subdomain : null,
    providerShopId: shopBound ? providerShopId : null,
    apiKeyConfigured: Boolean(env["AUTOFLOW_API_KEY"]?.trim()),
    apiPasswordConfigured: Boolean(env["AUTOFLOW_API_PASSWORD"]?.trim()),
    credentialsConfigured,
    shopBindingConfigured: binding.success,
    shopBound,
    webhookEnabled,
    webhookSecurityConfigured,
    appointmentsEnabled,
    workflowReady: Boolean(
      shopBound && subdomain && providerShopId && webhookEnabled && webhookSecurityConfigured,
    ),
    appointmentsReady: shopBound && credentialsConfigured && appointmentsEnabled,
    webhookPath: "/api/webhooks/autoflow",
  };
}

export async function loadAutoflowHealth(
  shopId: string,
  connection: AutoflowConnectionMetadata,
): Promise<Pick<AutoflowSettingsResponse, "health" | "healthError">> {
  const health: AutoflowSettingsResponse["health"] = {
    lastWebhookReceivedAt: null,
    workflowLastSuccessAt: null,
    appointmentsLastSuccessAt: null,
  };
  if (!connection.shopBound) return { health };
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [webhook, workflow, appointments] = await Promise.all([
      supabaseAdmin
        .from("autoflow_webhook_events")
        .select("received_at")
        .eq("shop_id", shopId)
        .eq("autoflow_shop_id", connection.providerShopId ?? "")
        .eq("event_type", "status_update")
        .neq("processing_status", "rejected")
        .order("received_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("autoflow_feed_snapshots")
        .select("succeeded_at")
        .eq("shop_id", shopId)
        .eq("feed", "workflow")
        .order("succeeded_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("autoflow_feed_snapshots")
        .select("succeeded_at")
        .eq("shop_id", shopId)
        .eq("feed", "appointments")
        .order("succeeded_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    health.lastWebhookReceivedAt = webhook.data?.received_at ?? null;
    health.workflowLastSuccessAt = workflow.data?.succeeded_at ?? null;
    health.appointmentsLastSuccessAt = appointments.data?.succeeded_at ?? null;
    return {
      health,
      ...(webhook.error || workflow.error || appointments.error
        ? {
            healthError:
              "Some recent activity could not be loaded. Connection settings are still available.",
          }
        : {}),
    };
  } catch {
    return {
      health,
      healthError: "Recent activity could not be loaded. Connection settings are still available.",
    };
  }
}

function requireBoundApi(shopId: string, env: Environment) {
  if (shopId !== env["AUTOFLOW_SHOPDESK_SHOP_ID"])
    throw new Error("AutoFlow credentials are not connected to this shop.");
  readAutoflowConfig(env);
}

/** Read-only GET probe; records, names, message bodies and secrets are never returned. */
export async function runAutoflowConnectionTest(
  shopId: string,
  timezone: string,
  env: Environment = process.env,
  read: typeof readAutoflow = readAutoflow,
  now = new Date(),
): Promise<AutoflowConnectionTest> {
  requireBoundApi(shopId, env);
  const checkedAt = now.toISOString();
  try {
    const today = shopToday(timezone, now);
    const payload = await read(
      { resource: "appointments", start: `${today}T00:00:00`, end: `${today}T23:59:59` },
      env,
    );
    const diagnostics = { invalidRows: 0 };
    const appointments = parseAutoflowAppointments(payload, timezone, checkedAt, diagnostics);
    return {
      ok: diagnostics.invalidRows === 0,
      checkedAt,
      appointmentCount: appointments.length,
      invalidRows: diagnostics.invalidRows,
      message: diagnostics.invalidRows
        ? "AutoFlow responded, but some appointment data could not be verified."
        : "AutoFlow responded successfully. Appointment access is working.",
    };
  } catch {
    return {
      ok: false,
      checkedAt,
      appointmentCount: null,
      invalidRows: null,
      message:
        "AutoFlow could not return a valid appointment list. Check the connection and API access, then try again.",
    };
  }
}

const roReference = z.union([z.string(), z.number()]).transform(String);
const dviDiagnosticSchema = z.object({
  success: z.literal(1),
  content: z.object({ invoice: roReference, dvis: z.array(z.unknown()).nullish() }),
});
const repairDiagnosticSchema = z.object({
  response: z.object({ ro_number: roReference, jobs: z.array(z.unknown()) }),
});
const workDiagnosticSchema = z.object({
  work_order: z.object({ invoice: roReference, dvi_items: z.array(z.unknown()) }),
});

/** Diagnosis contains presence/counts only; the private fields remain on the server. */
export async function runAutoflowWorkOrderInspection(
  shopId: string,
  repairOrderNumber: string,
  env: Environment = process.env,
  read: typeof readAutoflow = readAutoflow,
): Promise<AutoflowWorkOrderDiagnostic> {
  requireBoundApi(shopId, env);
  const { repairOrderNumber: ro } = inspectAutoflowWorkOrderSchema.parse({ repairOrderNumber });
  const requests = await Promise.allSettled([
    read({ resource: "dvi", roNumber: ro }, env),
    read({ resource: "repair_order", roNumber: ro }, env),
    read({ resource: "work_order", roNumber: ro }, env),
  ]);
  const inspect = (
    result: PromiseSettledResult<unknown>,
    resource: "dvi" | "repair_order" | "work_order",
  ): AutoflowResourceDiagnostic => {
    if (result.status === "rejected") return { status: "unavailable", count: null };
    const payload = result.value;
    if (resource === "dvi") {
      const parsed = dviDiagnosticSchema.safeParse(payload);
      if (!parsed.success) return { status: "invalid", count: null };
      if (parsed.data.content.invoice !== ro) return { status: "mismatch", count: null };
      return { status: "available", count: parsed.data.content.dvis?.length ?? null };
    }
    const identity =
      resource === "repair_order"
        ? repairDiagnosticSchema.safeParse(payload)
        : workDiagnosticSchema.safeParse(payload);
    if (identity.success) {
      const actual =
        "response" in identity.data
          ? identity.data.response.ro_number
          : identity.data.work_order.invoice;
      if (actual !== ro) return { status: "mismatch", count: null };
    }
    try {
      const description =
        resource === "repair_order"
          ? parseRepairOrderDescription(payload, ro)
          : parseWorkOrderDescription(payload, ro);
      const count = identity.success
        ? "response" in identity.data
          ? identity.data.response.jobs.length
          : identity.data.work_order.dvi_items.length
        : 0;
      return { status: description ? "available" : "empty", count };
    } catch {
      return { status: "invalid", count: null };
    }
  };
  return {
    checkedAt: new Date().toISOString(),
    repairOrderNumber: ro,
    dvi: inspect(requests[0]!, "dvi"),
    repairOrder: inspect(requests[1]!, "repair_order"),
    workOrder: inspect(requests[2]!, "work_order"),
  };
}
