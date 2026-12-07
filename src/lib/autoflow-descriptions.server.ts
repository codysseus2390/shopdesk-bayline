import { z } from "zod";
import { readAutoflow } from "./autoflow.server";
import { DEFAULT_AUTOFLOW_SETTINGS, type AutoflowSettings } from "./autoflow-settings";

import type { WorkflowRow } from "./autoflow-workflow";
import { isKnownWorkflowStatus, normalizeWorkflowStatus } from "./tv-board";
import { isFinishedJob } from "./import-records";
import { autoflowId, optionalAutoflowId } from "./autoflow-schema";
import { publicBoardLabel } from "./board-public";
import {
  emptyAutoflowDetails,
  matchingAutoflowDetails,
  validateAutoflowStaffUrl,
  type AutoflowVisitDetails,
} from "./autoflow-visit-details";

type DescriptionSettings = Pick<
  AutoflowSettings,
  "serviceDescriptionsEnabled" | "descriptionSource"
>;

const reference = z.union([z.string(), z.number()]).transform(String);
const identitySchema = z.object({
  success: z.literal(1),
  content: z.object({ invoice: reference, remote_ticket_id: reference.nullish() }).passthrough(),
});
const detailsSchema = z.object({
  customer_id: optionalAutoflowId,
  customer_remote_id: optionalAutoflowId,
  vehicle_remote_id: optionalAutoflowId,
  dvis: z.array(z.object({ status_id: autoflowId })).nullish(),
  shop_url: z.unknown().optional(),
});
const text = z.string().nullish();
const repairOrderSchema = z.object({
  status: z.literal(200),
  errors: z.array(z.unknown()).max(0).optional(),
  response: z.union([
    z.object({
      ro_number: reference,
      jobs: z.array(
        z.object({
          name: text,
          description: text,
          items: z.array(z.object({ type: text, name: text, description: text })).optional(),
        }),
      ),
    }),
    // AutoFlow returns [] when its repair-order module has no record for the RO.
    z.array(z.unknown()).max(0),
  ]),
});
const workOrderSchema = z.object({
  status: z.literal(200),
  errors: z.array(z.unknown()).max(0).optional(),
  work_order: z.object({
    invoice: reference,
    dvi_items: z.array(
      z.object({
        name: text,
        labor: z.array(z.object({ description: text })).optional(),
        parts: z.array(z.object({ description: text })).optional(),
      }),
    ),
  }),
});
const dviReasonSchema = z.array(z.object({ details: text }));
const descriptionSourceVersion = "repair-order-items-v1";
/** Work-order item names that group lines rather than describe the service. */
const genericItemName = /^(notes?|other|misc\.?|miscellaneous|general)$/i;

/** Decode provider-escaped text, which React still renders as text, never HTML. */
function plainText(value: string) {
  const entities: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return value
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (original, entity: string) => {
      if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? original;
      const code =
        entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : original;
    })
    .trim();
}

function combineDescriptions(descriptions: string[]) {
  return [...new Set(descriptions)].join(" · ") || null;
}

/** Only job/item fields carry service text; notes are never used (DVI reasons are a separate fallback). */
export function parseRepairOrderDescription(payload: unknown, ro: string) {
  const { response } = repairOrderSchema.parse(payload);
  if (Array.isArray(response)) return null;
  if (response.ro_number !== ro)
    throw new Error("Autoflow repair-order description does not match this repair order.");
  return combineDescriptions(
    response.jobs.flatMap((job) => {
      const label = plainText(job.name ?? "") || plainText(job.description ?? "");
      return label
        ? [label]
        : (job.items ?? [])
            .map((item) => plainText(item.description ?? "") || plainText(item.name ?? ""))
            .filter(Boolean);
    }),
  );
}

export function parseWorkOrderDescription(payload: unknown, ro: string) {
  const { work_order } = workOrderSchema.parse(payload);
  if (work_order.invoice !== ro)
    throw new Error("Autoflow work-order description does not match this repair order.");
  return combineDescriptions(
    work_order.dvi_items.flatMap((job) => {
      const name = plainText(job.name ?? "");
      const lines = [...(job.labor ?? []), ...(job.parts ?? [])]
        .map((item) => plainText(item.description ?? ""))
        .filter(Boolean);
      // A generic group name ("Notes", "Other") is not a service; its lines are.
      if (name && genericItemName.test(name)) return lines;
      return name ? [name] : lines;
    }),
  );
}

/** AutoFlow's live ticket stage from the identity-checked DVI. Bookings and unknown values
 * return null so the webhook stage stands; status webhooks are not always delivered. */
export function parseDviStatus(payload: unknown, row: WorkflowRow): string | null {
  const { content } = identitySchema.parse(payload);
  if (
    content.invoice !== row.repair_order_number ||
    (row.remote_ticket_id && content.remote_ticket_id !== row.remote_ticket_id)
  )
    return null;
  const status = content["current_status"];
  if (typeof status !== "string" || !status.trim()) return null;
  if (/^(appointment|scheduled)$/.test(normalizeWorkflowStatus(status))) return null;
  return isKnownWorkflowStatus(status) ? status.trim() : null;
}

/** The customer's stated reason for the visit, from the already-fetched DVI response. Used only
 * when the repair order and work order give no text. Notes are never read, and entries with
 * contact details or identifiers are dropped before they can reach a shared display. */
export function parseDviVisitReason(payload: unknown, row: WorkflowRow): string | null {
  const { content } = identitySchema.parse(payload);
  if (
    content.invoice !== row.repair_order_number ||
    (row.remote_ticket_id && content.remote_ticket_id !== row.remote_ticket_id)
  )
    throw new Error("Autoflow visit details do not match this repair order.");
  const reasons = dviReasonSchema.safeParse(content["reason_vehicle_is_here"]);
  if (!reasons.success) return null;
  const text = combineDescriptions(
    reasons.data.flatMap((reason) => {
      const label = plainText(reason.details ?? "");
      return label && publicBoardLabel(label) !== null ? [label] : [];
    }),
  );
  return text ? text.slice(0, 500) : null;
}

/** Validate the DVI identity and enrich staff context independently of service text. */
export function parseAutoflowVisitDetails(
  payload: unknown,
  row: WorkflowRow,
  subdomain: string | undefined,
): { details?: AutoflowVisitDetails } {
  const { content } = identitySchema.parse(payload);
  if (
    content.invoice !== row.repair_order_number ||
    (row.remote_ticket_id && content.remote_ticket_id !== row.remote_ticket_id)
  )
    throw new Error("Autoflow visit details do not match this repair order.");
  if (row.autoflow_details?.visit_id && row.autoflow_details.visit_id !== row.external_id)
    throw new Error("Autoflow visit details do not match this visit.");
  const prior = row.autoflow_details?.visit_id === row.external_id ? row.autoflow_details : null;
  const visitId = row.external_id;
  const dvis = detailsSchema.shape.dvis.safeParse(content["dvis"]);
  if (dvis.success && dvis.data?.some((dvi) => dvi.status_id !== visitId))
    throw new Error("Autoflow visit details do not match this visit.");
  // Malformed optional groups cannot bypass an independently readable identity conflict.
  for (const key of ["customer_id", "customer_remote_id", "vehicle_remote_id"] as const) {
    const id = optionalAutoflowId.safeParse(content[key]);
    if (id.success && id.data && prior?.[key] && id.data !== prior[key])
      throw new Error("Autoflow visit details do not match this visit.");
  }
  const parsed = detailsSchema.safeParse(content);
  // Optional malformed detail groups cannot erase matching verified staff context.
  if (!parsed.success) return {};
  const incoming = parsed.data;
  const details: AutoflowVisitDetails = {
    ...emptyAutoflowDetails(),
    visit_id: visitId,
    customer_id: incoming.customer_id ?? prior?.customer_id ?? null,
    customer_remote_id: incoming.customer_remote_id ?? prior?.customer_remote_id ?? null,
    vehicle_id: prior?.vehicle_id ?? null,
    vehicle_remote_id: incoming.vehicle_remote_id ?? prior?.vehicle_remote_id ?? null,
    questionnaire: prior?.questionnaire ?? [],
    staff_url:
      incoming.shop_url === undefined
        ? (prior?.staff_url ?? null)
        : validateAutoflowStaffUrl(incoming.shop_url, subdomain, visitId),
  };
  return { details };
}

function visitReferenceParts(row: WorkflowRow) {
  return [row.identity_key, row.repair_order_number, row.remote_ticket_id ?? null];
}

/** Scoped by the caller's authenticated shop; never carry text to another visit/RO. */
export function descriptionReference(
  row: WorkflowRow,
  source: AutoflowSettings["descriptionSource"] = DEFAULT_AUTOFLOW_SETTINGS.descriptionSource,
): string | null {
  const version =
    source === "repair_order_with_work_order_fallback"
      ? descriptionSourceVersion
      : `${descriptionSourceVersion}:${source}`;
  return row.repair_order_number && row.repair_order_number !== "0"
    ? JSON.stringify([...visitReferenceParts(row), version])
    : null;
}

function matchingDetailsReference(row: WorkflowRow, savedReference: string | null | undefined) {
  return (
    descriptionReference(row) !== null &&
    (savedReference === descriptionReference(row) ||
      savedReference === descriptionReference(row, "repair_order") ||
      savedReference === descriptionReference(row, "work_order") ||
      savedReference === JSON.stringify(visitReferenceParts(row)))
  );
}

function discardUnverifiedDescription(
  row: WorkflowRow,
  source: AutoflowSettings["descriptionSource"] = DEFAULT_AUTOFLOW_SETTINGS.descriptionSource,
): WorkflowRow {
  const reference = descriptionReference(row, source);
  const eventService = row.event_service?.trim() || null;
  const { event_service: _previousEventService, ...withoutEventService } = row;
  const keptEvent = eventService ? { event_service: eventService } : {};
  if (reference && row.description_reference === reference)
    return { ...withoutEventService, ...keptEvent };
  const matchingStaffContext =
    row.autoflow_details && matchingDetailsReference(row, row.description_reference);
  return {
    ...withoutEventService,
    ...keptEvent,
    // A webhook service title is not a legacy note. Keep it when no verified
    // repair-order description is available. An empty event leaves the field missing.
    requested_service: eventService,
    // A legacy same-visit DVI reference still anchors safe staff context. Migrate
    // that anchor while discarding note text; null service remains missing.
    description_reference: matchingStaffContext ? reference : null,
    // The old source version invalidates note text, not same-visit staff context.
    ...(row.description_reference &&
    !matchingDetailsReference(row, row.description_reference) &&
    row.autoflow_details
      ? { autoflow_details: { ...row.autoflow_details, questionnaire: [], staff_url: null } }
      : {}),
  };
}

export function retainVerifiedDescriptions(
  rows: WorkflowRow[],
  previous: WorkflowRow[],
  source: AutoflowSettings["descriptionSource"] = DEFAULT_AUTOFLOW_SETTINGS.descriptionSource,
) {
  const saved = new Map(previous.map((row) => [row.identity_key, row]));
  return rows.map((row) => {
    const reference = descriptionReference(row, source);
    const prior = saved.get(row.identity_key);
    const result = discardUnverifiedDescription(row, source);
    if (reference && prior?.description_reference === reference) {
      result.requested_service = prior.requested_service;
      result.description_reference = reference;
    }
    const details = result.autoflow_details;
    const savedDetails = prior?.autoflow_details;
    if (
      matchingDetailsReference(row, prior?.description_reference) &&
      savedDetails?.visit_id === row.external_id &&
      !row.flags.some((flag) => flag.endsWith("reference unreadable")) &&
      (!details ||
        (details.visit_id === row.external_id && matchingAutoflowDetails(details, savedDetails)))
    ) {
      result.autoflow_details = {
        ...savedDetails,
        ...details,
        customer_id: details?.customer_id ?? savedDetails.customer_id,
        customer_remote_id: details?.customer_remote_id ?? savedDetails.customer_remote_id,
        vehicle_id: details?.vehicle_id ?? savedDetails.vehicle_id,
        vehicle_remote_id: details?.vehicle_remote_id ?? savedDetails.vehicle_remote_id,
        questionnaire: savedDetails.questionnaire,
        staff_url: savedDetails.staff_url,
      };
      // Recovery can merge a legacy context into a row with no reference. Keep
      // its verified identity anchor for subsequent replay during DVI outages.
      result.description_reference = reference;
    }
    return result;
  });
}

/** Small server-only cache coalesces TV/board refreshes; no customer details are logged. */
export function createDescriptionLoader(read = readAutoflow, now = Date.now, budgetMs = 3000) {
  const cache = new Map<
    string,
    { expires: number; dvi: Promise<unknown>; repair?: Promise<unknown>; work?: Promise<unknown> }
  >();
  return async (
    rows: WorkflowRow[],
    shopId: string,
    env: Record<string, string | undefined>,
    settings: DescriptionSettings = DEFAULT_AUTOFLOW_SETTINGS,
  ) => {
    const result = rows.map((row) => ({
      ...discardUnverifiedDescription(row, settings.descriptionSource),
      ...(!settings.serviceDescriptionsEnabled ? { requested_service: null } : {}),
    }));
    // Tickets with no service text yet go first, so a tight budget never starves them.
    const queue = [...result].sort(
      (a, b) => Number(a.requested_service !== null) - Number(b.requested_service !== null),
    );
    let next = 0;
    let expired = false;
    const worker = async () => {
      while (!expired && next < queue.length) {
        const row = queue[next++]!;
        const ro = row.repair_order_number;
        const reference = descriptionReference(row, settings.descriptionSource);
        if (!ro || !reference || isFinishedJob(row)) continue;
        const key = JSON.stringify([shopId, env["AUTOFLOW_SUBDOMAIN"], reference]);
        let entry = cache.get(key);
        if (!entry || entry.expires <= now()) {
          if (cache.size >= 256) cache.delete(cache.keys().next().value!);
          entry = {
            expires: now() + 60_000,
            dvi: read({ resource: "dvi", roNumber: ro }, env).catch(() => undefined),
          };
          cache.set(key, entry);
        }
        try {
          const payload = await entry.dvi;
          if (expired) continue;
          // Raw cached DVI responses must match this row's current identity each time.
          const enrichment = parseAutoflowVisitDetails(payload, row, env["AUTOFLOW_SUBDOMAIN"]);
          const visitReason = parseDviVisitReason(payload, row);
          if (enrichment.details) row.autoflow_details = enrichment.details;
          // A missed close or stage webhook must not leave the visit on the board.
          const liveStatus = parseDviStatus(payload, row);
          if (liveStatus) row.job_status = liveStatus;
          // Null means missing text; a validated DVI can anchor safe staff recovery
          // even when the separate service endpoints fail or exceed this budget.
          row.description_reference = reference;
          if (!settings.serviceDescriptionsEnabled) continue;
          let description: string | null | undefined;
          if (settings.descriptionSource !== "work_order") {
            entry.repair ??= read({ resource: "repair_order", roNumber: ro }, env).catch(
              () => undefined,
            );
            try {
              description = parseRepairOrderDescription(await entry.repair, ro);
            } catch {
              description = undefined;
            }
          }
          if (expired) continue;
          if (
            settings.descriptionSource === "work_order" ||
            (settings.descriptionSource === "repair_order_with_work_order_fallback" && !description)
          ) {
            entry.work ??= read({ resource: "work_order", roNumber: ro }, env).catch(
              () => undefined,
            );
            let fallback: string | null | undefined;
            try {
              fallback = parseWorkOrderDescription(await entry.work, ro);
            } catch {
              fallback = undefined;
            }
            // One empty module does not prove the unavailable module is empty.
            description =
              settings.descriptionSource === "work_order"
                ? fallback
                : fallback || (description === null && fallback === null ? null : undefined);
          }
          if (expired) continue;
          // No repair-order or work-order text: fall back to the visit reason from the same DVI.
          const text =
            description || (description === undefined ? null : row.event_service?.trim() || null);
          if (text) row.requested_service = text;
          else if (visitReason) row.requested_service = visitReason;
          else if (description !== undefined) row.requested_service = null;
        } catch {
          // Failed reads and identity conflicts preserve only already verified job text.
        }
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve();
      }, budgetMs);
    });
    try {
      await Promise.race([
        Promise.all(Array.from({ length: Math.min(4, result.length) }, worker)),
        deadline,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    // Pending reads may fill their cache later, but never mutate a returned board response.
    return result.map((row) => ({ ...row }));
  };
}

export const loadAutoflowDescriptions = createDescriptionLoader();
