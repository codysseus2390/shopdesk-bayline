import { createHash } from "node:crypto";
import { assertDeploymentTarget } from "./deployment-target";
import { autoflowReceiptSchema } from "./autoflow-schema";
import { isKnownWorkflowStatus, normalizeWorkflowStatus } from "./tv-board";
import {
  receiveAutoflowWebhook,
  storeEvent,
  type AutoflowInboxRecord,
} from "./autoflow-webhook.server";

const providerShopId = (env: Record<string, string | undefined>) =>
  `replay-${env["SHOPDESK_PREVIEW_REPLAY_CAPTURE_ID"]}`;
const subdomain = "shopdesk-preview";

/** In-memory staging binding; never puts production webhook settings in process.env. */
export function previewAutoflowEnvironment(env: Record<string, string | undefined>) {
  assertDeploymentTarget(env);
  if (env["VERCEL_ENV"] !== "preview" || env["SHOPDESK_PREVIEW_REPLAY_ENABLED"] !== "true")
    return env;
  return {
    ...env,
    AUTOFLOW_WEBHOOK_ENABLED: "true",
    AUTOFLOW_SHOPDESK_SHOP_ID: env["SHOPDESK_PREVIEW_SHOP_ID"],
    AUTOFLOW_SHOP_ID: providerShopId(env),
    AUTOFLOW_SUBDOMAIN: subdomain,
    AUTOFLOW_APPOINTMENTS_ENABLED: "false",
  };
}

/** Captured status events use existing size/time/signature validation and durable deduplication.
 * Only status/timestamp survive. IDs are deterministic within the approved capture;
 * customer/vehicle/unknown fields are discarded before staging storage.
 */
export async function receiveAutoflowReplay(
  request: Request,
  env: Record<string, string | undefined> = process.env,
  save: (record: AutoflowInboxRecord) => Promise<void> = storeEvent,
): Promise<Response> {
  try {
    assertDeploymentTarget(env);
  } catch {
    return Response.json({ message: "Unsafe replay configuration." }, { status: 503 });
  }
  if (env["VERCEL_ENV"] !== "preview" || env["SHOPDESK_PREVIEW_REPLAY_ENABLED"] !== "true")
    return Response.json({ message: "Captured replay is disabled." }, { status: 503 });
  const captureId = env["SHOPDESK_PREVIEW_REPLAY_CAPTURE_ID"]!;
  const mappedId = (kind: string, id: string) =>
    `replay-${createHash("sha256")
      .update(JSON.stringify([captureId, kind, id]))
      .digest("hex")}`;
  let invalidStatus = false;
  const result = await receiveAutoflowWebhook(
    request,
    {
      AUTOFLOW_WEBHOOK_ENABLED: "true",
      AUTOFLOW_SHOPDESK_SHOP_ID: env["SHOPDESK_PREVIEW_SHOP_ID"],
      AUTOFLOW_SHOP_ID: env["SHOPDESK_PREVIEW_REPLAY_SOURCE_SHOP_ID"],
      AUTOFLOW_SUBDOMAIN: env["SHOPDESK_PREVIEW_REPLAY_SOURCE_SUBDOMAIN"],
      AUTOFLOW_WEBHOOK_SECURITY_KEY: env["SHOPDESK_PREVIEW_REPLAY_KEY"],
    },
    async (record) => {
      const event = autoflowReceiptSchema.parse(record.payload);
      const id = mappedId("event", event.event.id);
      const status = replayStatus(event.ticket.status);
      if (!status) {
        invalidStatus = true;
        throw new Error("Unsupported replay status.");
      }
      await save({
        shop_id: env["SHOPDESK_PREVIEW_SHOP_ID"]!,
        autoflow_shop_id: providerShopId(env),
        event_id: id,
        event_type: "status_update",
        payload: {
          event: {
            id,
            type: "status_update",
            ...(event.event.timestamp ? { timestamp: event.event.timestamp } : {}),
          },
          shop: { id: providerShopId(env), domain: `${subdomain}.autotext.me` },
          ticket: {
            id: mappedId("ticket", event.ticket.id),
            status,
          },
          replay: { capture_id: captureId, source: "captured_event" },
        },
      });
    },
  );
  return invalidStatus
    ? Response.json(
        { message: "Captured replay requires an approved status label." },
        {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        },
      )
    : result;
}

/** Exact labels only: arbitrary provider status text may contain private information. */
function replayStatus(status: string): string | null {
  const label = normalizeWorkflowStatus(status);
  return isKnownWorkflowStatus(label) ||
    [
      "waiting",
      "waiting for parts",
      "in progress",
      "in shop",
      "approved",
      "working",
      "repairing",
    ].includes(label)
    ? label
    : null;
}
