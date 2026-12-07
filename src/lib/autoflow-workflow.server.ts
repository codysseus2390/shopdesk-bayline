import {
  isAutoflowWorkflowRow,
  omitEventService,
  projectAutoflowWorkflow,
  type InboxEvent,
  type WorkflowRow,
} from "./autoflow-workflow";
import {
  loadAutoflowDescriptions,
  retainVerifiedDescriptions,
} from "./autoflow-descriptions.server";
import type { AutoflowParseDiagnostics } from "./autoflow-schema";
import { DEFAULT_AUTOFLOW_SETTINGS, type AutoflowSettings } from "./autoflow-settings";

type EventRow = InboxEvent & { id: string };
type Cursor = { received_at: string; id: string };
const projections = new Map<
  string,
  {
    rows: WorkflowRow[];
    cursor: Cursor | undefined;
    fullAt: number;
    invalidRows: number;
    latestEventAt: string | null;
    latestReceiptAt: string | null;
    unresolvedEvents: number;
  }
>();

/** The caller must first verify approved membership in shopId. */
export async function loadAutoflowWorkflow(
  shopId: string,
  timezone: string,
  seeds: WorkflowRow[],
  env: Record<string, string | undefined> = process.env,
  diagnostics?: AutoflowParseDiagnostics,
  recovered: WorkflowRow[] = [],
  settings: AutoflowSettings = DEFAULT_AUTOFLOW_SETTINGS,
) {
  if (!settings.workflowEnabled) return null;
  if (env["AUTOFLOW_WEBHOOK_ENABLED"] !== "true" || shopId !== env["AUTOFLOW_SHOPDESK_SHOP_ID"])
    return null;
  const providerShopId = env["AUTOFLOW_SHOP_ID"];
  const subdomain = env["AUTOFLOW_SUBDOMAIN"];
  if (!providerShopId || !subdomain) throw new Error("Autoflow workflow is not configured.");
  const key = JSON.stringify([
    shopId,
    providerShopId,
    subdomain,
    timezone,
    env["VERCEL_ENV"],
    settings.serviceDescriptionsEnabled,
    settings.descriptionSource,
  ]);
  const previous = projections.get(key);
  const now = Date.now();
  // Periodically replay fully to honor inbox rejections and baseline corrections.
  // No historical cutoff: old unfinished visits must remain visible.
  const full = !previous || now - previous.fullAt >= 300_000;
  const cursor = full ? undefined : previous.cursor;
  const events: EventRow[] = [];
  const baseline = seeds;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  for (let offset = 0; ; offset += 500) {
    let query = supabaseAdmin
      .from("autoflow_webhook_events")
      .select("id, payload, received_at")
      .eq("shop_id", shopId)
      .eq("autoflow_shop_id", providerShopId)
      .eq("event_type", "status_update")
      .neq("processing_status", "rejected")
      .order("received_at")
      .order("id")
      .range(offset, offset + 499);
    // Inclusive boundary avoids losing multiple inserts sharing one timestamp.
    if (cursor) query = query.gte("received_at", cursor.received_at);
    const { data, error } = await query;
    if (error) throw new Error("Autoflow workflow could not be refreshed.");
    events.push(
      ...data.filter(
        (row) => !cursor || row.received_at > cursor.received_at || row.id > cursor.id,
      ),
    );
    if (data.length < 500) break;
  }
  const parsed: AutoflowParseDiagnostics = {
    invalidRows: 0,
    latestEventAt: full ? null : previous.latestEventAt,
    latestReceiptAt: full ? null : previous.latestReceiptAt,
    unresolvedEvents: full ? 0 : previous.unresolvedEvents,
  };
  const projected = projectAutoflowWorkflow(
    events,
    full ? baseline : previous.rows,
    providerShopId,
    subdomain,
    timezone,
    parsed,
  );
  const rows = await loadAutoflowDescriptions(
    retainVerifiedDescriptions(
      projected,
      (previous?.rows ?? recovered).filter(isAutoflowWorkflowRow),
      settings.descriptionSource,
    ),
    shopId,
    env,
    settings,
  );
  const invalidRows = parsed.invalidRows + (full ? 0 : previous.invalidRows);
  if (diagnostics) {
    diagnostics.invalidRows = invalidRows;
    diagnostics.latestEventAt = parsed.latestEventAt ?? null;
    diagnostics.latestReceiptAt = parsed.latestReceiptAt ?? null;
    diagnostics.unresolvedEvents = parsed.unresolvedEvents ?? 0;
  }
  if (projections.size >= 64 && !projections.has(key))
    projections.delete(projections.keys().next().value!);
  const last = events.at(-1);
  projections.set(key, {
    rows,
    cursor: last ? { received_at: last.received_at, id: last.id } : cursor,
    fullAt: full ? now : previous.fullAt,
    invalidRows,
    latestEventAt: parsed.latestEventAt ?? null,
    latestReceiptAt: parsed.latestReceiptAt ?? null,
    unresolvedEvents: parsed.unresolvedEvents ?? 0,
  });
  return rows.map(omitEventService);
}
