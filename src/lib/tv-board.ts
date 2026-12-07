import type { TvStatus } from "@/components/tv/tv-status";
import { type BoardSource, isFinishedJob } from "./import-records";
import { shopToday } from "./metrics-math";
import type { AutoflowVisitFields } from "./autoflow-visit-details";

export interface TvBoardJob extends AutoflowVisitFields {
  retained_appointment?: "omitted" | "fallback";
  board_source?: BoardSource;
  id: string;
  customer_name: string | null;
  vehicle_label: string | null;
  requested_service: string | null;
  /** Provider-supplied WO/RO number; appointment and visit IDs are separate. */
  repair_order_number?: string | null;
  appointment_at: string | null;
  arrival_at: string | null;
  job_status: string | null;
  local_status: string | null;
  record_kind?: string;
  needs_review?: boolean;
}

export const normalizeWorkflowStatus = (value: string | null) =>
  (value ?? "")
    .toLowerCase()
    .replace(/[()_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const upcomingStatus = /^(appointment|scheduled)$/;
const inShopStatus =
  /^(check\s*in|checked\s*in|inspect(?:ing|ion)?|estimating|waiting (?:on )?approval|waiting (?:on )?parts|servicing|parts|parts(?:\/tires)? received)$/;
const readyStatus = /^ready(?: for pickup)?$/;

export function isReadyStatus(value: string | null): boolean {
  return readyStatus.test(normalizeWorkflowStatus(value));
}

export function isPaymentStatus(value: string | null): boolean {
  return /^(paid|invoiced)$/.test(normalizeWorkflowStatus(value));
}

export function isCancellationStatus(value: string | null): boolean {
  return /^(cancelled|canceled|voided)$/.test(normalizeWorkflowStatus(value));
}

/** Recorded work completion or handoff, excluding ambiguous administrative closure. */
export function isWorkCompletionStatus(value: string | null): boolean {
  return (
    isReadyStatus(value) ||
    (isFinishedJob({ job_status: value }) &&
      !isCancellationStatus(value) &&
      !/^closed?$/.test(normalizeWorkflowStatus(value)))
  );
}

type VisitStatus = Pick<
  TvBoardJob,
  "job_status" | "local_status" | "record_kind" | "retained_appointment"
>;

export function isAwaitingPickup(job: {
  record_kind?: string | null;
  job_status?: string | null;
  local_status?: string | null;
}): boolean {
  return (
    job.record_kind !== "appointment" &&
    !isFinishedJob(job) &&
    (isReadyStatus(job.job_status ?? null) || isReadyStatus(job.local_status ?? null))
  );
}

export function isCheckinStatus(value: string | null): boolean {
  return /^(check\s*in|checked\s*in)$/.test(normalizeWorkflowStatus(value));
}

export function isKnownWorkflowStatus(value: string | null): boolean {
  const status = normalizeWorkflowStatus(value);
  return (
    upcomingStatus.test(status) ||
    inShopStatus.test(status) ||
    readyStatus.test(status) ||
    isPaymentStatus(status) ||
    isFinishedJob({ job_status: value })
  );
}

export function workflowStatus(job: VisitStatus): TvStatus | "unconfirmed" {
  const status = normalizeWorkflowStatus(job.job_status);
  // A staff completion override remains authoritative until they clear it.
  if (isAwaitingPickup(job) || isFinishedJob(job)) return "done";
  if (job.record_kind === "appointment" && job.retained_appointment === "omitted")
    return "unconfirmed";
  // A bill or an unresolved job stage cannot establish a booking or physical arrival.
  if (isPaymentStatus(status) || (!status && job.record_kind === "job")) {
    if (inShopStatus.test(normalizeWorkflowStatus(job.local_status))) return "in_shop";
    return job.record_kind === "appointment" ? "upcoming" : "unconfirmed";
  }
  if (!status || upcomingStatus.test(status)) return "upcoming";
  // Unknown provider stages remain in the active shop queue and carry a review flag.
  return "in_shop";
}

export function withinNextTwelveHours(iso: string | null, now: number): boolean {
  if (!iso) return false;
  const time = Date.parse(iso);
  return time >= now && time <= now + 12 * 60 * 60 * 1000;
}

export function tvTime(iso: string | null, timezone: string): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "Time unavailable";
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  });
}

export function checkinElapsed(iso: string | null, now: number): string {
  if (!iso) return "Not checked in";
  const seconds = Math.floor((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "Check-in time unavailable";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Workflow visits can have their own scheduled time. */
export interface TvWorkflowLike extends AutoflowVisitFields {
  retained_appointment?: "omitted" | "fallback";
  id: string;
  customer_name: string | null;
  vehicle_label: string | null;
  requested_service: string | null;
  repair_order_number?: string | null;
  arrival_at: string | null;
  job_status: string | null;
  local_status: string | null;
  appointment_at?: string | null;
  record_kind?: string;
  needs_review?: boolean;
}

/** Board rows from different sources or kinds stay distinct; see linkedVisitId for AutoFlow. */
export function boardRecordKey(row: { id: string; record_kind?: string | null }) {
  return JSON.stringify([row.record_kind ?? null, row.id]);
}

/** AutoFlow keeps one ID for a booking and the ticket it becomes (check-in, Ready, Close or
 * cancel), so an equal `autoflow:` ID is the same visit. Imported records never link by ID. */
export function linkedVisitId(row: { id: string }): string | null {
  return row.id.startsWith("autoflow:") ? row.id : null;
}

export function buildTodaySchedule(
  appointments: TvBoardJob[],
  workflowRows: TvWorkflowLike[],
  timezone: string,
  today: string,
): TvBoardJob[] {
  const scheduled = new Map<string, TvBoardJob>();
  const tickets = new Map<string, TvWorkflowLike>();
  for (const row of workflowRows) {
    const id = linkedVisitId(row);
    if (id) tickets.set(id, row);
  }
  const linked = new Set<string>();
  for (const [records, kind] of [
    [appointments, "appointment"],
    [workflowRows, "job"],
  ] as const) {
    for (const booked of records) {
      const ticketId = kind === "appointment" ? linkedVisitId(booked) : null;
      const ticket = ticketId ? tickets.get(ticketId) : undefined;
      if (kind === "job" && linked.has(booked.id)) continue;
      // A linked booking takes its ticket's status, check-in, WO and service, keeping its time.
      // A ticket is current evidence, so the booking's retained-review marker does not carry over.
      const { retained_appointment: _retained, ...current } = ticket ?? booked;
      const row: TvWorkflowLike = ticket
        ? {
            ...current,
            customer_name: ticket.customer_name ?? booked.customer_name,
            vehicle_label: ticket.vehicle_label ?? booked.vehicle_label,
            requested_service: ticket.requested_service ?? booked.requested_service,
            ...(!ticket.requested_service &&
              booked.service_visible !== undefined && { service_visible: booked.service_visible }),
            ...(ticket.wait_dropoff == null &&
              booked.wait_dropoff !== undefined && { wait_dropoff: booked.wait_dropoff }),
            ...(ticket.autoflow_details == null &&
              booked.autoflow_details !== undefined && {
                autoflow_details: booked.autoflow_details,
              }),
            appointment_at: booked.appointment_at ?? null,
            record_kind: ticket.record_kind ?? "job",
          }
        : booked;
      if (ticket) linked.add(ticket.id);
      const time = row.appointment_at;
      // Ready for pickup is Done on the rest of the board; don't keep it on today's list.
      if (!time || !Number.isFinite(Date.parse(time)) || workflowStatus(row) === "done") continue;
      if (shopToday(timezone, new Date(time)) !== today) continue;
      const entry: TvBoardJob = {
        id: row.id,
        record_kind: row.record_kind ?? kind,
        customer_name: row.customer_name,
        vehicle_label: row.vehicle_label,
        requested_service: row.requested_service,
        appointment_at: time,
        arrival_at: row.arrival_at,
        job_status: row.job_status,
        ...(row.retained_appointment && { retained_appointment: row.retained_appointment }),
        local_status: row.local_status,
        ...(row.service_visible !== undefined && { service_visible: row.service_visible }),
        ...(row.repair_order_number !== undefined && {
          repair_order_number: row.repair_order_number,
        }),
        ...(row.wait_dropoff !== undefined && { wait_dropoff: row.wait_dropoff }),
        ...(row.autoflow_details !== undefined && { autoflow_details: row.autoflow_details }),
        ...(row.needs_review !== undefined && { needs_review: row.needs_review }),
      };
      scheduled.set(boardRecordKey(entry), entry);
    }
  }
  return [...scheduled.values()].sort((a, b) =>
    (a.appointment_at ?? "").localeCompare(b.appointment_at ?? ""),
  );
}

export function buildTvBoard(
  board: {
    appointments: TvBoardJob[];
    jobs: TvBoardJob[];
    jobsWithoutArrival: TvBoardJob[];
    done: TvBoardJob[];
    /** Timed records for the full shop day. */
    scheduleToday?: TvBoardJob[];
    /** Full appointment feed, including visits that have already left today's schedule. */
    appointmentRows?: TvBoardJob[];
    /** Every workflow visit, including closed ones, for linking AutoFlow bookings to tickets. */
    workflowRows?: TvWorkflowLike[];
    timezone: string;
  },
  now: number,
) {
  // Unchanged rolling window, still used by the dashboard's "next 12 hours" panel.
  const schedule = board.appointments.filter((job) =>
    withinNextTwelveHours(job.appointment_at, now),
  );
  // Imported Ready visits can be in the job buckets. Older board snapshots also put
  // same-day closures in done, which remains available to order-history consumers.
  // Linked schedule entries carry the booking reason when a ticket has no service text yet.
  const linkedSchedule = new Map(
    (board.scheduleToday ?? []).map((entry) => [boardRecordKey(entry), entry]),
  );
  const visits = new Map<string, TvBoardJob>();
  for (const job of [...board.done, ...board.jobs, ...board.jobsWithoutArrival]) {
    const entry = linkedVisitId(job) ? linkedSchedule.get(boardRecordKey(job)) : undefined;
    visits.set(
      boardRecordKey(job),
      !job.requested_service && entry?.requested_service
        ? {
            ...job,
            requested_service: entry.requested_service,
            ...(entry.service_visible !== undefined && { service_visible: entry.service_visible }),
          }
        : job,
    );
  }
  const jobs = [...visits.values()];
  const activeJobs = jobs.filter((job) => workflowStatus(job) !== "done");
  const done = jobs.filter(isAwaitingPickup);
  const ticketIds = new Set(
    [...(board.workflowRows ?? []), ...jobs].flatMap((job) => linkedVisitId(job) ?? []),
  );
  const pendingAppointments = new Map(
    [...schedule, ...(board.scheduleToday ?? [])]
      .filter((job) => !isFinishedJob(job) && workflowStatus(job) !== "done")
      // A booking whose AutoFlow ticket exists is shown, counted and closed through that ticket.
      .filter(
        (job) => job.record_kind !== "appointment" || !ticketIds.has(linkedVisitId(job) ?? ""),
      )
      .map((job) => [boardRecordKey(job), job]),
  );
  const nextUp = [
    ...activeJobs,
    ...[...pendingAppointments.values()].filter((job) => !visits.has(boardRecordKey(job))),
  ];

  // TV Mode's Today's Schedule: the whole shop day, staying visible through
  // check-in and servicing, dropping off once the visit is Done (Ready) or closed.
  const todaySchedule = board.scheduleToday ?? [];
  const nextAppointment =
    todaySchedule
      .filter(
        (job) =>
          workflowStatus(job) === "upcoming" &&
          job.arrival_at === null &&
          job.appointment_at &&
          Date.parse(job.appointment_at) >= now,
      )
      .sort((a, b) => (a.appointment_at ?? "").localeCompare(b.appointment_at ?? ""))[0] ?? null;

  return {
    schedule,
    todaySchedule,
    nextUp,
    counts: {
      inShop: nextUp.filter((job) => workflowStatus(job) === "in_shop").length,
      upcoming: nextUp.filter((job) => workflowStatus(job) === "upcoming").length,
      done: done.length,
    },
    done,
    nextAppointment,
  };
}
