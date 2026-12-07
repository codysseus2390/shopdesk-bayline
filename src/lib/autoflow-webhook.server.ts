import { z } from "zod";
import { createHash } from "node:crypto";
import type { Json } from "@/integrations/supabase/types";
import { verifyAutoflowWebhookHash } from "./autoflow.server";
import { autoflowReceiptSchema } from "./autoflow-schema";

export interface AutoflowInboxRecord {
  shop_id: string;
  autoflow_shop_id: string;
  event_id: string;
  event_type: "status_update";
  payload: Record<string, unknown>;
}

export async function storeEvent(record: AutoflowInboxRecord): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("autoflow_webhook_events").upsert(
    // Payload originates in JSON.parse and is validated above the storage boundary.
    { ...record, payload: record.payload as Json },
    { onConflict: "shop_id,autoflow_shop_id,event_type,event_id", ignoreDuplicates: true },
  );
  if (error) throw new Error("Autoflow inbox unavailable.");
}

const response = (status: number, message: string) =>
  Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });

const rejectionEventIdSchema = z.object({
  event: z.object({ id: autoflowReceiptSchema.shape.event.shape.id }),
});

const zodTypeNames = new Set<string>([
  "string",
  "nan",
  "number",
  "integer",
  "float",
  "boolean",
  "date",
  "bigint",
  "symbol",
  "function",
  "undefined",
  "null",
  "array",
  "object",
  "unknown",
  "promise",
  "void",
  "never",
  "map",
  "set",
]);

type RejectionIssue = {
  path: string;
  code: string;
  expected?: string;
  received?: string;
};

function rejectionIssues(error: z.ZodError): RejectionIssue[] {
  return error.issues.slice(0, 20).map((issue) => {
    const diagnostic: RejectionIssue = { path: issue.path.join("."), code: issue.code };
    // invalid_type carries zod type names. Other codes carry literals or nested errors.
    if (issue.code === z.ZodIssueCode.invalid_type) {
      if (zodTypeNames.has(issue.expected)) diagnostic.expected = issue.expected;
      if (zodTypeNames.has(issue.received)) diagnostic.received = issue.received;
    }
    return diagnostic;
  });
}

function verifiedTicketStatus(payload: unknown): string | undefined {
  const ticket =
    typeof payload === "object" && payload !== null && "ticket" in payload
      ? payload.ticket
      : undefined;
  const status =
    typeof ticket === "object" && ticket !== null && "status" in ticket ? ticket.status : undefined;
  return typeof status === "string" ? status.trim().slice(0, 40) : undefined;
}

type RejectionReason =
  | "invalid_payload"
  | "invalid_status_event"
  | "future_timestamp"
  | "missing_ticket_status"
  | "invalid_event_type";

/** Log-only view of event.type: charset [A-Za-z0-9 _-], trimmed, capped at 60. */
function loggedEventType(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || !("event" in payload)) return null;
  const event = payload.event;
  if (typeof event !== "object" || event === null || !("type" in event)) return null;
  if (event.type == null) return null;
  const sanitized = String(event.type)
    .replace(/[^A-Za-z0-9 _-]/g, "")
    .trim()
    .slice(0, 60);
  return sanitized.length > 0 ? sanitized : null;
}

function ticketStatusMissing(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
  if (!("ticket" in payload)) return false;
  const ticket = payload.ticket;
  if (typeof ticket !== "object" || ticket === null || Array.isArray(ticket)) return false;
  if (!("status" in ticket)) return true;
  return ticket.status === null;
}

/** AutoFlow text-message events can carry a ticket without a status; they never change a visit. */
const messageEventTypes = new Set(["inbound_message", "message_status"]);

function isMessageEvent(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || !("event" in payload)) return false;
  const event = payload.event;
  if (typeof event !== "object" || event === null || !("type" in event)) return false;
  return typeof event.type === "string" && messageEventTypes.has(event.type.trim());
}

function eventTypeLengthRejected(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return false;
  if (!("event" in payload)) return false;
  const event = payload.event;
  if (typeof event !== "object" || event === null || Array.isArray(event)) return false;
  if (!("type" in event) || typeof event.type !== "string") return false;
  const trimmed = event.type.trim();
  return trimmed.length < 1 || trimmed.length > 60;
}

function logRejection(
  reason: RejectionReason,
  payload?: unknown,
  signature?: string,
  key?: string,
  error?: z.ZodError,
): void {
  try {
    const parsedId = rejectionEventIdSchema.safeParse(payload);
    // The provider signature binds only the ID, never the other payload fields.
    const eventIdVerified =
      parsedId.success && verifyAutoflowWebhookHash(parsedId.data.event.id, signature ?? null, key);
    const eventIdFingerprint = eventIdVerified
      ? createHash("sha256").update(parsedId.data.event.id).digest("hex")
      : undefined;
    const ticketStatus = eventIdVerified ? verifiedTicketStatus(payload) : undefined;
    console.warn(
      JSON.stringify({
        event: "autoflow_webhook_rejected",
        reason,
        http_status: 400,
        ts: new Date().toISOString(),
        event_type: loggedEventType(payload),
        ...(eventIdFingerprint ? { event_id_sha256: eventIdFingerprint } : {}),
        ...(ticketStatus !== undefined ? { ticket_status: ticketStatus } : {}),
        ...(error ? { issues: rejectionIssues(error) } : {}),
      }),
    );
  } catch {
    // Diagnostics must not change validation, acknowledgement or retry behavior.
  }
}

/** Acknowledges only durable inbox storage. Does not trust event bodies for job writes. */
export async function receiveAutoflowWebhook(
  request: Request,
  env: Record<string, string | undefined> = process.env,
  save: (record: AutoflowInboxRecord) => Promise<void> = storeEvent,
): Promise<Response> {
  if (request.method !== "POST") return response(405, "Method not allowed.");
  const shopId = z.string().uuid().safeParse(env["AUTOFLOW_SHOPDESK_SHOP_ID"]);
  const providerShopId = env["AUTOFLOW_SHOP_ID"]?.trim();
  const subdomain = env["AUTOFLOW_SUBDOMAIN"];
  const key = env["AUTOFLOW_WEBHOOK_SECURITY_KEY"];
  if (
    env["AUTOFLOW_WEBHOOK_ENABLED"] !== "true" ||
    !shopId.success ||
    !providerShopId ||
    !subdomain ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain) ||
    !key?.trim()
  )
    return response(503, "Webhook receiver is not configured.");

  const signature = request.headers.get("X-atme-hash");
  if (!signature || !/^[a-f0-9]{64}$/.test(signature)) return response(401, "Invalid webhook.");
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    return response(415, "JSON required.");
  }

  // Bound the actual stream, including when Content-Length is absent or incorrect.
  const maxBytes = 128 * 1024;
  if (Number(request.headers.get("content-length")) > maxBytes)
    return response(413, "Payload too large.");
  if (!request.body) {
    logRejection("invalid_payload");
    return response(400, "Invalid payload.");
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let payload: unknown;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return response(413, "Payload too large.");
      }
      chunks.push(value);
    }
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    logRejection("invalid_payload");
    return response(400, "Invalid payload.");
  } finally {
    reader.releaseLock();
  }
  // Header shape was checked above. The hash check stays below; nothing here is stored.
  if (ticketStatusMissing(payload) && isMessageEvent(payload)) {
    // Acknowledge only a signed message event, so AutoFlow stops retrying it. Never stored.
    const parsedId = rejectionEventIdSchema.safeParse(payload);
    if (parsedId.success && verifyAutoflowWebhookHash(parsedId.data.event.id, signature, key)) {
      try {
        console.info(
          JSON.stringify({
            event: "autoflow_webhook_skipped",
            reason: "message_event_without_ticket_status",
            ts: new Date().toISOString(),
            event_type: loggedEventType(payload),
            event_id_sha256: createHash("sha256").update(parsedId.data.event.id).digest("hex"),
          }),
        );
      } catch {
        // Diagnostics must not change acknowledgement behavior.
      }
      return response(200, "Ignored.");
    }
  }
  if (ticketStatusMissing(payload)) {
    logRejection("missing_ticket_status", payload, signature, key);
    return response(400, "Ticket status is required.");
  }
  if (eventTypeLengthRejected(payload)) {
    logRejection("invalid_event_type", payload, signature, key);
    return response(400, "Invalid event type.");
  }
  const parsed = autoflowReceiptSchema.safeParse(payload);
  if (!parsed.success) {
    logRejection("invalid_status_event", payload, signature, key, parsed.error);
    return response(400, "Unsupported or invalid status event.");
  }
  const event = parsed.data;
  if (!verifyAutoflowWebhookHash(event.event.id, signature, key))
    return response(401, "Invalid webhook.");
  if (event.shop.id !== providerShopId || event.shop.domain !== `${subdomain}.autotext.me`) {
    return response(403, "Shop mismatch.");
  }
  if (event.event.timestamp && Date.parse(event.event.timestamp) > Date.now() + 300_000) {
    logRejection("future_timestamp", event, signature, key);
    return response(400, "Invalid event time.");
  }
  try {
    await save({
      shop_id: shopId.data,
      autoflow_shop_id: providerShopId,
      event_id: event.event.id,
      // CHECK (event_type = 'status_update'). The trimmed provider event.type
      // stays only on payload.event.type and is not queried, filtered, or rendered.
      event_type: "status_update",
      // Missing provider time remains durably pending_review in the private inbox.
      payload: event,
    });
  } catch {
    return response(503, "Webhook storage unavailable. Retry later.");
  }
  return response(200, "Received.");
}
