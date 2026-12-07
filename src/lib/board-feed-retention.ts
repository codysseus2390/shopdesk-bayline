import type { BoardFeedHealth } from "./board-feed-cache";
import {
  buildTodaySchedule,
  isAwaitingPickup,
  isWorkCompletionStatus,
  type TvBoardJob,
  type TvWorkflowLike,
} from "./tv-board";
import { isAutoflowBoardRow as isAutoflow } from "./import-records";
import { shopToday } from "./metrics-math";
import type { AutoflowVisitFields } from "./autoflow-visit-details";

type FeedJob = TvBoardJob & { identity_key?: string | null };
interface RetainableBoard {
  shopId: string;
  customerDetailsVisible?: boolean;
  autoflowSettingsKey?: string;
  timezone: string;
  shopToday: string;
  feedHealth: { appointments: BoardFeedHealth; workflow: BoardFeedHealth };
  appointmentRows: TvBoardJob[];
  workflowRows: TvWorkflowLike[];
  appointments: TvBoardJob[];
  appointmentsWithoutTime: TvBoardJob[];
  appointmentsToday: TvBoardJob[];
  jobs: FeedJob[];
  jobsWithoutArrival: FeedJob[];
  done: FeedJob[];
  scheduleToday: TvBoardJob[];
}

function shouldRetain(previous: BoardFeedHealth, current: BoardFeedHealth): boolean {
  return (
    current.status === "error" &&
    previous.lastSuccessAt !== null &&
    Number.isFinite(Date.parse(previous.lastSuccessAt)) &&
    (!current.lastSuccessAt ||
      Date.parse(previous.lastSuccessAt) > Date.parse(current.lastSuccessAt))
  );
}

/** Protect each feed against an empty serverless cold-start fallback without
 * concealing the failed refresh or borrowing records from another shop. */
export function retainBoardFeeds<T extends RetainableBoard>(
  previous: T | undefined,
  current: T,
): T {
  if (
    !previous ||
    previous.shopId !== current.shopId ||
    previous.timezone !== current.timezone ||
    previous.customerDetailsVisible !== current.customerDetailsVisible ||
    previous.autoflowSettingsKey !== current.autoflowSettingsKey
  )
    return current;
  const appointments = shouldRetain(
    previous.feedHealth.appointments,
    current.feedHealth.appointments,
  );
  const workflow = shouldRetain(previous.feedHealth.workflow, current.feedHealth.workflow);
  if (!appointments && !workflow) return current;
  const next = { ...current, feedHealth: { ...current.feedHealth } };
  // A later permission decision applies even when using this tab's old feed.
  const visible = <R extends AutoflowVisitFields>(rows: R[]) =>
    current.customerDetailsVisible === true
      ? rows
      : rows.map((row) =>
          row.autoflow_details === undefined ? row : { ...row, autoflow_details: null },
        );
  if (appointments) {
    const retainProvider = (local: TvBoardJob[], cached: TvBoardJob[]) =>
      visible([
        ...local.filter((row) => !isAutoflow(row)),
        ...cached
          .filter(
            (row) =>
              isAutoflow(row) &&
              (!row.appointment_at ||
                shopToday(next.timezone, new Date(row.appointment_at)) >= next.shopToday),
          )
          .map((row) =>
            row.retained_appointment ? { ...row, retained_appointment: "fallback" as const } : row,
          ),
      ]);
    next.appointmentRows = retainProvider(current.appointmentRows, previous.appointmentRows);
    next.appointments = retainProvider(current.appointments, previous.appointments).sort((a, b) =>
      (a.appointment_at ?? "").localeCompare(b.appointment_at ?? ""),
    );
    next.appointmentsWithoutTime = retainProvider(
      current.appointmentsWithoutTime,
      previous.appointmentsWithoutTime,
    );
    next.feedHealth.appointments = {
      ...previous.feedHealth.appointments,
      ...current.feedHealth.appointments,
      lastSuccessAt: previous.feedHealth.appointments.lastSuccessAt,
      providerEventAt: previous.feedHealth.appointments.providerEventAt,
      invalidCount: previous.feedHealth.appointments.invalidCount,
    };
  }
  if (workflow) {
    next.workflowRows = visible(previous.workflowRows);
    next.jobs = visible([
      ...current.jobs.filter((job) => !isAutoflow(job)),
      ...previous.jobs.filter(isAutoflow),
    ]);
    next.jobsWithoutArrival = visible([
      ...current.jobsWithoutArrival.filter((job) => !isAutoflow(job)),
      ...previous.jobsWithoutArrival.filter(isAutoflow),
    ]);
    next.done = visible([
      ...current.done.filter((job) => !isAutoflow(job)),
      ...previous.done.filter(
        (job) =>
          isAutoflow(job) &&
          (isAwaitingPickup(job) ||
            (previous.shopToday === current.shopToday && isWorkCompletionStatus(job.job_status))),
      ),
    ]);
    next.feedHealth.workflow = {
      ...previous.feedHealth.workflow,
      ...current.feedHealth.workflow,
      lastSuccessAt: previous.feedHealth.workflow.lastSuccessAt,
      providerEventAt: previous.feedHealth.workflow.providerEventAt,
      providerReceivedAt: previous.feedHealth.workflow.providerReceivedAt ?? null,
      lastReconciledAt: previous.feedHealth.workflow.lastReconciledAt ?? null,
      unresolvedCount: previous.feedHealth.workflow.unresolvedCount ?? 0,
      invalidCount: previous.feedHealth.workflow.invalidCount,
    };
  }
  next.appointmentsToday = next.appointments.filter(
    (row) =>
      row.appointment_at &&
      shopToday(next.timezone, new Date(row.appointment_at)) === next.shopToday,
  );
  next.scheduleToday = buildTodaySchedule(
    next.appointmentRows,
    next.workflowRows,
    next.timezone,
    next.shopToday,
  );
  return next;
}
