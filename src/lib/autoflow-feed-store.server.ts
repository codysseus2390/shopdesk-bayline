import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import type { FeedStore } from "./board-feed-cache";
import { isAutoflowWorkflowRow, type WorkflowRow } from "./autoflow-workflow";
import { autoflowDetailsSchema, validateAutoflowStaffUrl } from "./autoflow-visit-details";

const nullableText = z.string().nullable();
const rowSchema = z.object({
  id: z.string(),
  record_kind: z.string(),
  external_id: z.string(),
  identity_key: z.string(),
  customer_name: nullableText,
  vehicle_label: nullableText,
  requested_service: nullableText,
  technician: nullableText,
  appointment_at: nullableText,
  arrival_at: nullableText,
  disposition: nullableText,
  job_status: nullableText,
  snapshot_at: z.string(),
  local_status: nullableText,
  local_note: nullableText,
  local_updated_at: nullableText,
  completed_at: nullableText,
  needs_review: z.boolean(),
  flags: z.array(z.string()),
  repair_order_number: nullableText.optional(),
  remote_ticket_id: nullableText.optional(),
  description_reference: nullableText.optional(),
  wait_dropoff: z.enum(["waiting", "drop_off"]).nullable().optional().catch(null),
  autoflow_details: autoflowDetailsSchema.nullable().optional().catch(null),
});
const storedSchema = z.object({
  rows: z.array(rowSchema),
  health: z.object({
    status: z.enum(["healthy", "degraded"]),
    lastSuccessAt: z.string(),
    invalidCount: z.number().int().nonnegative(),
    message: nullableText,
    providerEventAt: nullableText,
    providerReceivedAt: nullableText.optional(),
    lastReconciledAt: nullableText.optional(),
    deliveryCompleteness: z.literal("unverified").optional(),
    unresolvedCount: z.number().int().nonnegative().optional(),
  }),
});

/** Only private service-role snapshots; customer details are never logged. */
export function createFeedStore(
  shopId: string,
  feed: "appointments" | "workflow",
  cacheKey: string,
): FeedStore<WorkflowRow> {
  return {
    async read() {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await supabaseAdmin
        .from("autoflow_feed_snapshots")
        .select("payload")
        .eq("shop_id", shopId)
        .eq("feed", feed)
        .eq("cache_key", cacheKey)
        .maybeSingle();
      if (error) throw new Error("Recovery snapshot is unavailable.");
      const parsed = storedSchema.safeParse(data?.payload);
      return parsed.success
        ? {
            health: {
              status: parsed.data.health.status,
              lastSuccessAt: parsed.data.health.lastSuccessAt,
              invalidCount: parsed.data.health.invalidCount,
              message: parsed.data.health.message,
              providerEventAt: parsed.data.health.providerEventAt,
              providerReceivedAt: parsed.data.health.providerReceivedAt ?? null,
              lastReconciledAt: parsed.data.health.lastReconciledAt ?? null,
              unresolvedCount: parsed.data.health.unresolvedCount ?? 0,
              ...(parsed.data.health.deliveryCompleteness
                ? { deliveryCompleteness: parsed.data.health.deliveryCompleteness }
                : {}),
            },
            rows: parsed.data.rows
              .filter((row) => feed !== "workflow" || isAutoflowWorkflowRow(row))
              .map((row) => {
                const details = row.autoflow_details;
                const matching =
                  details &&
                  ((row.record_kind === "appointment" &&
                    details.appointment_id === row.external_id &&
                    details.visit_id === null) ||
                    (row.record_kind === "job" &&
                      details.visit_id === row.external_id &&
                      details.appointment_id === null));
                return {
                  ...row,
                  repair_order_number: row.repair_order_number ?? null,
                  remote_ticket_id: row.remote_ticket_id ?? null,
                  description_reference: row.description_reference ?? null,
                  wait_dropoff: row.wait_dropoff ?? null,
                  autoflow_details: matching
                    ? {
                        ...details,
                        staff_url: validateAutoflowStaffUrl(
                          details.staff_url,
                          process.env["AUTOFLOW_SUBDOMAIN"],
                          details.visit_id,
                        ),
                      }
                    : null,
                };
              }),
          }
        : null;
    },
    async write(value) {
      if (!value.health.lastSuccessAt || !value.rows) return;
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin.rpc("save_autoflow_feed_snapshot", {
        p_shop_id: shopId,
        p_feed: feed,
        p_cache_key: cacheKey,
        p_payload: JSON.parse(JSON.stringify(value)) as Json,
        p_succeeded_at: value.health.lastSuccessAt,
      });
      if (error) throw new Error("Recovery snapshot could not be saved.");
    },
  };
}
