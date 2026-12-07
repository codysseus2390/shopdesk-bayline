import { z } from "zod";

/** Counts rejected provider rows without retaining customer data in diagnostics. */
export interface AutoflowParseDiagnostics {
  invalidRows: number;
  latestEventAt?: string | null;
  latestReceiptAt?: string | null;
  unresolvedEvents?: number;
}

export const autoflowId = z
  .union([z.string().trim().min(1).max(120), z.number().int().nonnegative()])
  .transform(String);

// AutoFlow emits {} for an unset invoice/remote ID. A populated object is still invalid.
export const optionalAutoflowId = z.preprocess(
  (value) =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
      ? null
      : value,
  autoflowId.nullish(),
);
const text = z.string().trim().max(1000).nullish();

/**
 * Provider `event.type` is any trimmed string of 1–60 characters. It is stored
 * only inside the receipt payload. The inbox `event_type` column stays
 * `status_update`. Workflow state uses `ticket.status`, not `event.type`.
 */
export const autoflowWebhookEventTypeSchema = z.string().trim().min(1).max(60);

const reasonForVisitItem = z.object({ title: z.string().trim().max(200).optional() }).strip();
const reasonForVisitSchema = z.array(reasonForVisitItem).max(20);

/** A bad service list must not reject the status event or be stored raw. */
function readReasonForVisit(value: unknown) {
  if (value == null) return undefined;
  const parsed = reasonForVisitSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Authenticated receipt may omit provider time; absence stays pending review. */
export const autoflowReceiptSchema = z
  .object({
    event: z.object({
      id: z.string().trim().min(1).max(256),
      type: autoflowWebhookEventTypeSchema,
      timestamp: z
        .string()
        .datetime({ offset: true })
        .refine((value) => Number.isFinite(Date.parse(value)))
        .optional(),
    }),
    shop: z.object({ id: autoflowId, domain: z.string().min(1).max(253) }),
    ticket: z.object({
      id: autoflowId,
      status: z.string().trim().min(1).max(120),
      invoice: optionalAutoflowId,
      remote_id: optionalAutoflowId,
      reason_for_visit: z.preprocess(readReasonForVisit, reasonForVisitSchema.optional()),
    }),
    customer: z
      .object({
        id: z.unknown().optional(),
        remote_id: z.unknown().optional(),
        firstname: text,
        lastname: text,
      })
      .nullish(),
    vehicle: z
      .object({
        id: z.unknown().optional(),
        remote_id: z.unknown().optional(),
        year: z.union([z.number(), z.string()]).nullish(),
        make: text,
        model: text,
      })
      .nullish(),
  })
  .strip();

/** A provider timestamp is required before an event can order business state. */
export const autoflowStatusEventSchema = autoflowReceiptSchema.extend({
  event: autoflowReceiptSchema.shape.event.extend({
    timestamp: autoflowReceiptSchema.shape.event.shape.timestamp.unwrap(),
  }),
});
