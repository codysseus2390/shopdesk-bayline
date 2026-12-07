import { z } from "zod";

/** ShopDesk preferences only. Provider credentials and subscription gates stay server-side. */
export const autoflowIntegrationSettingsSchema = z
  .object({
    workflowEnabled: z.boolean(),
    appointmentsEnabled: z.boolean(),
    appointmentHorizonDays: z.union([z.literal(7), z.literal(14), z.literal(30)]),
    serviceDescriptionsEnabled: z.boolean(),
    descriptionSource: z.enum([
      "repair_order_with_work_order_fallback",
      "repair_order",
      "work_order",
    ]),
    refreshSeconds: z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(120)]),
    showWaitingStatus: z.boolean(),
    showTechnician: z.boolean(),
    showAppointmentReasons: z.boolean(),
    showQuestionnaire: z.boolean(),
    showCustomerReferences: z.boolean(),
    showInspectionLinks: z.boolean(),
  })
  .strict();

export type AutoflowIntegrationSettings = z.infer<typeof autoflowIntegrationSettingsSchema>;
export type AutoflowSettings = AutoflowIntegrationSettings;

export const DEFAULT_AUTOFLOW_SETTINGS: AutoflowIntegrationSettings = {
  workflowEnabled: true,
  appointmentsEnabled: true,
  appointmentHorizonDays: 30,
  serviceDescriptionsEnabled: true,
  descriptionSource: "repair_order_with_work_order_fallback",
  refreshSeconds: 15,
  showWaitingStatus: true,
  showTechnician: true,
  showAppointmentReasons: true,
  showQuestionnaire: true,
  showCustomerReferences: true,
  showInspectionLinks: true,
};

export const saveAutoflowSettingsSchema = z
  .object({
    settings: autoflowIntegrationSettingsSchema,
    expectedRevision: z.number().int().min(0).max(2_147_483_646),
  })
  .strict();

export const inspectAutoflowWorkOrderSchema = z
  .object({
    repairOrderNumber: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine(
        (value) =>
          value !== "." &&
          value !== ".." &&
          !/[/\\]/.test(value) &&
          !Array.from(value).some((character) => {
            const code = character.charCodeAt(0);
            return code < 32 || code === 127;
          }),
        "Enter a valid work-order number.",
      ),
  })
  .strict();

export interface SavedAutoflowSettings {
  settings: AutoflowIntegrationSettings;
  revision: number;
  storageReady: boolean;
  updatedAt: string | null;
}

export interface AutoflowConnectionMetadata {
  subdomain: string | null;
  providerShopId: string | null;
  apiKeyConfigured: boolean;
  apiPasswordConfigured: boolean;
  credentialsConfigured: boolean;
  shopBindingConfigured: boolean;
  shopBound: boolean;
  webhookEnabled: boolean;
  webhookSecurityConfigured: boolean;
  appointmentsEnabled: boolean;
  workflowReady: boolean;
  appointmentsReady: boolean;
  webhookPath: "/api/webhooks/autoflow";
}

export interface AutoflowSettingsResponse extends SavedAutoflowSettings {
  canEdit: boolean;
  canInspectWorkOrders: boolean;
  connection: AutoflowConnectionMetadata;
  health: {
    lastWebhookReceivedAt: string | null;
    workflowLastSuccessAt: string | null;
    appointmentsLastSuccessAt: string | null;
  };
  healthError?: string;
}

export interface AutoflowConnectionTest {
  ok: boolean;
  checkedAt: string;
  appointmentCount: number | null;
  invalidRows: number | null;
  message: string;
}

export interface AutoflowResourceDiagnostic {
  status: "available" | "empty" | "unavailable" | "invalid" | "mismatch";
  count: number | null;
}

export interface AutoflowWorkOrderDiagnostic {
  checkedAt: string;
  repairOrderNumber: string;
  dvi: AutoflowResourceDiagnostic;
  repairOrder: AutoflowResourceDiagnostic;
  workOrder: AutoflowResourceDiagnostic;
}
