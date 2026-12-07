import { appointmentInstant, parseAutoflowAppointments } from "./autoflow-appointments";
import {
  isCheckinStatus,
  isKnownWorkflowStatus,
  isPaymentStatus,
  isReadyStatus,
  isWorkCompletionStatus,
  normalizeWorkflowStatus,
} from "./tv-board";
import {
  autoflowReceiptSchema,
  autoflowStatusEventSchema,
  optionalAutoflowId,
  type AutoflowParseDiagnostics,
} from "./autoflow-schema";
import { emptyAutoflowDetails, matchingAutoflowDetails } from "./autoflow-visit-details";

export type WorkflowRow = Omit<
  ReturnType<typeof parseAutoflowAppointments>[number],
  | "arrival_at"
  | "job_status"
  | "local_status"
  | "local_note"
  | "local_updated_at"
  | "technician"
  | "disposition"
> & {
  arrival_at: string | null;
  job_status: string | null;
  local_status: string | null;
  local_note: string | null;
  local_updated_at: string | null;
  technician: string | null;
  disposition: string | null;
  completed_at: string | null;
  repair_order_number?: string | null;
  remote_ticket_id?: string | null;
  description_reference?: string | null;
  /** Service titles from this visit's webhook. Server cache only; stripped before the client. */
  event_service?: string | null;
};

/** Drop the server-only service cache before a row leaves the workflow loader. */
export function omitEventService<T extends { event_service?: string | null }>(
  row: T,
): Omit<T, "event_service"> {
  const { event_service: _eventService, ...rest } = row;
  return rest;
}

/** `ticket.reason_for_visit[].title` — the same service text appointments already use. */
export function serviceFromReasonForVisit(
  reasons: ReadonlyArray<{ title?: string | null | undefined }> | null | undefined,
): string | null {
  const titles = (reasons ?? [])
    .map((reason) => reason.title?.trim() ?? "")
    .filter((title) => title.length > 0);
  const text = [...new Set(titles)].join(" · ");
  return text ? text.slice(0, 500) : null;
}
/** Appointment IDs do not establish a workflow visit, even with the same prefix. */
export function isAutoflowWorkflowRow(row: { record_kind?: string; identity_key?: string | null }) {
  return row.record_kind === "job" && Boolean(row.identity_key?.startsWith("autoflow:"));
}

const statusKey = (status: string | null) =>
  isCheckinStatus(status)
    ? "checkin"
    : isReadyStatus(status)
      ? "ready"
      : normalizeWorkflowStatus(status);

export interface InboxEvent {
  payload: unknown;
  received_at: string;
}

/** Appointment ticket statuses stay off the workflow board. `event.type` is not consulted. */
function isAppointmentDelivery(ticketStatus: string): boolean {
  return /^(appointment|scheduled)$/.test(normalizeWorkflowStatus(ticketStatus));
}

/** Display projection only: snapshots and the append-only inbox are never rewritten. */
export function projectAutoflowWorkflow(
  events: InboxEvent[],
  seeds: WorkflowRow[],
  providerShopId: string,
  subdomain: string,
  timezone: string,
  diagnostics?: AutoflowParseDiagnostics,
): WorkflowRow[] {
  const rows = new Map<string, WorkflowRow>(
    seeds.filter(isAutoflowWorkflowRow).map((row) => [
      row.identity_key,
      {
        ...row,
        completed_at: isWorkCompletionStatus(row.job_status) ? row.completed_at : null,
        repair_order_number:
          row.repair_order_number ??
          row.flags.find((flag) => flag.startsWith("autoflow_ro:"))?.slice(12) ??
          null,
      },
    ]),
  );
  const parsed = events
    .flatMap((record) => {
      const invalid = () => {
        if (diagnostics) diagnostics.invalidRows++;
        return [];
      };
      const receipt = autoflowReceiptSchema.safeParse(record.payload);
      if (!receipt.success) return invalid();
      if (
        receipt.data.shop.id !== providerShopId ||
        receipt.data.shop.domain !== `${subdomain}.autotext.me`
      )
        return invalid();
      if (isAppointmentDelivery(receipt.data.ticket.status)) return [];
      const received = Date.parse(record.received_at);
      if (!Number.isFinite(received)) return invalid();
      const receivedAt = new Date(received).toISOString();
      if (diagnostics && (!diagnostics.latestReceiptAt || receivedAt > diagnostics.latestReceiptAt))
        diagnostics.latestReceiptAt = receivedAt;
      if (!receipt.data.event.timestamp) {
        if (diagnostics) diagnostics.unresolvedEvents = (diagnostics.unresolvedEvents ?? 0) + 1;
        // Retain the last known state. Receipt time is never a business timestamp.
        return [];
      }
      const result = autoflowStatusEventSchema.safeParse(receipt.data);
      if (!result.success) return invalid();
      const event = result.data;
      if (event.shop.id !== providerShopId || event.shop.domain !== `${subdomain}.autotext.me`)
        return invalid();
      const instant = appointmentInstant(event.event.timestamp, timezone);
      if (!instant || !Number.isFinite(received) || Date.parse(instant) > received + 300_000)
        return invalid();
      return [{ event, instant }];
    })
    .sort(
      (a, b) =>
        a.instant.localeCompare(b.instant) ||
        a.event.event.id.localeCompare(b.event.event.id) ||
        JSON.stringify(a.event).localeCompare(JSON.stringify(b.event)),
    );
  const stages = new Map<string, Set<string>>();
  for (const { event, instant } of parsed) {
    if (isPaymentStatus(event.ticket.status)) continue;
    const key = JSON.stringify([event.ticket.id, instant]);
    const statuses = stages.get(key) ?? new Set<string>();
    statuses.add(statusKey(event.ticket.status));
    stages.set(key, statuses);
  }
  const latestEventAt = parsed.at(-1)?.instant;
  if (
    diagnostics &&
    latestEventAt &&
    (!diagnostics.latestEventAt || latestEventAt > diagnostics.latestEventAt)
  ) {
    diagnostics.latestEventAt = latestEventAt;
  }
  for (const { event, instant } of parsed) {
    // AutoFlow can issue a new ticket id within one visit; the RO and remote id stay the same.
    const sameVisit =
      !rows.has(`autoflow:${event.ticket.id}`) && event.ticket.invoice && event.ticket.remote_id
        ? [...rows.values()].find(
            (row) =>
              row.repair_order_number === event.ticket.invoice &&
              row.remote_ticket_id === event.ticket.remote_id,
          )
        : undefined;
    const identity = sameVisit?.identity_key ?? `autoflow:${event.ticket.id}`;
    const prior = rows.get(identity);
    // The RO reference is needed even when a verified baseline is newer than this event.
    if (prior) {
      prior.repair_order_number ??= event.ticket.invoice ?? null;
      prior.remote_ticket_id ??= event.ticket.remote_id ?? null;
    }
    const billing = isPaymentStatus(event.ticket.status);
    const billingBaseline = prior && isPaymentStatus(prior.job_status);
    // A bill carries metadata, but its timestamp cannot advance the operational stage.
    const retainedStage = billing && !billingBaseline ? prior : undefined;
    const equalPrior =
      prior &&
      !billingBaseline &&
      !billing &&
      Date.parse(prior.snapshot_at) === Date.parse(instant);
    const ambiguous = retainedStage
      ? retainedStage.flags.includes("conflicting Autoflow statuses at the same time")
      : (stages.get(JSON.stringify([event.ticket.id, instant]))?.size ?? 0) > 1 ||
        Boolean(
          equalPrior &&
          (prior.flags.includes("conflicting Autoflow statuses at the same time") ||
            (prior.job_status && statusKey(prior.job_status) !== statusKey(event.ticket.status))),
        );
    const checkin = !ambiguous && isCheckinStatus(event.ticket.status);
    // Preserve the earliest known check-in across all later workflow transitions.
    let arrival =
      checkin && (!prior?.arrival_at || Date.parse(instant) < Date.parse(prior.arrival_at))
        ? instant
        : (prior?.arrival_at ?? null);
    if (ambiguous && arrival && Date.parse(arrival) === Date.parse(instant)) arrival = null;
    if (
      prior &&
      (!billingBaseline || billing) &&
      Date.parse(prior.snapshot_at) > Date.parse(instant)
    ) {
      prior.arrival_at = arrival;
      continue;
    }
    const base = parseAutoflowAppointments(
      {
        response_code: 200,
        appointments: [
          {
            id: event.ticket.id,
            customer: {
              first_name: event.customer?.firstname,
              last_name: event.customer?.lastname,
            },
            vehicle: event.vehicle,
          },
        ],
      },
      timezone,
      instant,
    )[0]!;
    const metadataFlags: string[] = [];
    const identityReference = (value: unknown, label: string) => {
      const reference = optionalAutoflowId.safeParse(value);
      if (reference.success) return reference.data ?? null;
      metadataFlags.push(`${label} unreadable`);
      return null;
    };
    const currentDetails = {
      ...emptyAutoflowDetails(),
      visit_id: event.ticket.id,
      customer_id: identityReference(event.customer?.id, "customer reference"),
      customer_remote_id: identityReference(event.customer?.remote_id, "remote customer reference"),
      vehicle_id: identityReference(event.vehicle?.id, "vehicle reference"),
      vehicle_remote_id: identityReference(event.vehicle?.remote_id, "remote vehicle reference"),
    };
    const priorDetails =
      prior?.autoflow_details?.visit_id === event.ticket.id ? prior.autoflow_details : null;
    const detailsMatch =
      metadataFlags.length === 0 &&
      matchingAutoflowDetails(currentDetails, priorDetails) &&
      (!event.ticket.invoice ||
        !prior?.repair_order_number ||
        event.ticket.invoice === prior.repair_order_number) &&
      (!event.ticket.remote_id ||
        !prior?.remote_ticket_id ||
        event.ticket.remote_id === prior.remote_ticket_id);
    const details = detailsMatch
      ? {
          ...priorDetails!,
          ...currentDetails,
          customer_id: currentDetails.customer_id ?? priorDetails!.customer_id,
          customer_remote_id: currentDetails.customer_remote_id ?? priorDetails!.customer_remote_id,
          vehicle_id: currentDetails.vehicle_id ?? priorDetails!.vehicle_id,
          vehicle_remote_id: currentDetails.vehicle_remote_id ?? priorDetails!.vehicle_remote_id,
          questionnaire: priorDetails!.questionnaire,
          staff_url: priorDetails!.staff_url,
        }
      : currentDetails;
    const visitService = serviceFromReasonForVisit(event.ticket.reason_for_visit);
    const eventService = visitService ?? prior?.event_service ?? null;
    const status = ambiguous ? null : event.ticket.status;
    const stage = retainedStage ?? {
      job_status: status,
      snapshot_at: instant,
      completed_at: isWorkCompletionStatus(status) ? instant : null,
    };
    const row: WorkflowRow = {
      ...base,
      ...prior,
      id: identity,
      ...(sameVisit ? { external_id: event.ticket.id } : {}),
      identity_key: identity,
      record_kind: "job",
      // AutoFlow reuses the booking ID as the ticket ID; the TV links them in buildTodaySchedule.
      // Booking-only fields (wait/drop-off) stay on the appointment row.
      wait_dropoff: prior?.wait_dropoff ?? null,
      autoflow_details: details,
      flags: [
        ...(prior?.flags ?? []).filter(
          (flag) =>
            flag !== "conflicting Autoflow statuses at the same time" &&
            ![
              "customer reference unreadable",
              "remote customer reference unreadable",
              "vehicle reference unreadable",
              "remote vehicle reference unreadable",
            ].includes(flag),
        ),
        ...metadataFlags,
        ...(ambiguous ? ["conflicting Autoflow statuses at the same time"] : []),
      ],
      needs_review: prior?.needs_review ?? false,
      repair_order_number: event.ticket.invoice ?? prior?.repair_order_number ?? null,
      remote_ticket_id: event.ticket.remote_id ?? prior?.remote_ticket_id ?? null,
      customer_name: base.customer_name ?? prior?.customer_name ?? null,
      vehicle_label: base.vehicle_label ?? prior?.vehicle_label ?? null,
      ...(eventService ? { event_service: eventService } : {}),
      requested_service: visitService ?? prior?.requested_service ?? null,
      arrival_at: arrival,
      job_status: stage.job_status,
      snapshot_at: stage.snapshot_at,
      completed_at: stage.completed_at,
    };
    rows.set(identity, row);
  }
  return [...rows.values()].map((row) => {
    const flags = row.flags.filter(
      (flag) => flag !== "check-in time missing" && flag !== "unrecognized Autoflow status",
    );
    if (!row.arrival_at) flags.push("check-in time missing");
    if (!isKnownWorkflowStatus(row.job_status)) flags.push("unrecognized Autoflow status");
    return { ...row, flags, needs_review: flags.length > 0 };
  });
}
