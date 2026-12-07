import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  inspectAutoflowWorkOrderSchema,
  saveAutoflowSettingsSchema,
  type AutoflowSettingsResponse,
  type SavedAutoflowSettings,
} from "./autoflow-settings";

export const getAutoflowIntegrationSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AutoflowSettingsResponse> => {
    const {
      requireAutoflowSettingsAccess,
      loadAutoflowSettings,
      autoflowConnectionMetadata,
      loadAutoflowHealth,
    } = await import("./autoflow-settings.server");
    const access = await requireAutoflowSettingsAccess(context.supabase, context.userId);
    const connection = autoflowConnectionMetadata(access.shopId);
    const [saved, health] = await Promise.all([
      loadAutoflowSettings(context.supabase, access.shopId),
      loadAutoflowHealth(access.shopId, connection),
    ]);
    return {
      ...saved,
      ...health,
      canEdit: true,
      canInspectWorkOrders: access.canInspectWorkOrders,
      connection,
    };
  });

export const saveAutoflowIntegrationSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => saveAutoflowSettingsSchema.parse(input))
  .handler(async ({ context, data }): Promise<SavedAutoflowSettings> => {
    const {
      requireAutoflowSettingsAccess,
      savedAutoflowSettingsRowSchema,
      isMissingAutoflowSettingsTable,
    } = await import("./autoflow-settings.server");
    const access = await requireAutoflowSettingsAccess(context.supabase, context.userId);
    const { data: saved, error } = await context.supabase.rpc(
      "save_autoflow_integration_settings",
      {
        p_shop_id: access.shopId,
        p_settings: data.settings,
        p_expected_revision: data.expectedRevision,
      },
    );
    if (error) {
      if (error.code === "P0001" && error.message.includes("settings changed"))
        throw new Error(
          "AutoFlow settings changed since you opened this page. Reload the saved settings before saving again.",
        );
      if (
        error.code === "PGRST202" ||
        error.code === "42883" ||
        isMissingAutoflowSettingsTable(error)
      )
        throw new Error(
          "AutoFlow settings storage is not ready. Ask an admin to complete the application update.",
        );
      throw new Error("AutoFlow settings could not be saved. Please try again.");
    }
    const parsed = savedAutoflowSettingsRowSchema.safeParse(saved);
    if (!parsed.success)
      throw new Error(
        "The save could not be verified. Reload the saved settings before trying again.",
      );
    return {
      settings: parsed.data.settings,
      revision: parsed.data.revision,
      storageReady: true,
      updatedAt: parsed.data.updated_at,
    };
  });

export const testAutoflowConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAutoflowSettingsAccess, runAutoflowConnectionTest } =
      await import("./autoflow-settings.server");
    const access = await requireAutoflowSettingsAccess(context.supabase, context.userId);
    return runAutoflowConnectionTest(access.shopId, access.timezone);
  });

export const inspectAutoflowWorkOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => inspectAutoflowWorkOrderSchema.parse(input))
  .handler(async ({ context, data }) => {
    const { requireAutoflowSettingsAccess, runAutoflowWorkOrderInspection } =
      await import("./autoflow-settings.server");
    const access = await requireAutoflowSettingsAccess(context.supabase, context.userId);
    if (!access.canInspectWorkOrders)
      throw new Error("Private customer-detail access is required to inspect work orders.");
    return runAutoflowWorkOrderInspection(access.shopId, data.repairOrderNumber);
  });
