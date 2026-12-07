import { publicBoardRow } from "./board-public";
import { previewAutoflowEnvironment } from "./autoflow-replay.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isAutoflowBoardRow, splitBoard, type BoardSource } from "./import-records";
import { shopToday } from "./metrics-math";
import {
  buildTodaySchedule,
  isAwaitingPickup,
  isWorkCompletionStatus,
  workflowStatus,
  type TvBoardJob,
} from "./tv-board";
import { isAutoflowWorkflowRow, type WorkflowRow } from "./autoflow-workflow";
import { createBoardFeedCache } from "./board-feed-cache";
import { loadAutoflowAppointments } from "./autoflow-appointments.server";
import { loadAutoflowWorkflow } from "./autoflow-workflow.server";
import { retainVerifiedDescriptions } from "./autoflow-descriptions.server";
import { createFeedStore } from "./autoflow-feed-store.server";
import {
  filterAppointmentHorizon,
  omittedAppointmentFlag,
  retainObservedAppointments,
} from "./autoflow-appointment-history";
import { loadAutoflowSettings } from "./autoflow-settings.server";
import { DEFAULT_AUTOFLOW_SETTINGS } from "./autoflow-settings";
import type { AutoflowParseDiagnostics } from "./autoflow-schema";
import type { AutoflowVisitFields } from "./autoflow-visit-details";
const workflowCache = createBoardFeedCache<WorkflowRow>();
const appointmentCache = createBoardFeedCache<WorkflowRow>();
/** Requires already authorized membership in shopId. Local queries use the member's RLS client. */
export async function loadBoardData(
  supabase: SupabaseClient<Database>,
  shopId: string,
  timezone: string,
  includeCustomerDetails = false,
) {
  const env = previewAutoflowEnvironment(process.env);
  const loaded = await loadAutoflowSettings(supabase, shopId);
  const settings =
    env["VERCEL_ENV"] === "preview"
      ? { ...loaded.settings, appointmentsEnabled: false, serviceDescriptionsEnabled: false }
      : loaded.settings;
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const result = includeCustomerDetails
      ? await supabase
          .from("shop_jobs")
          .select(
            "id, record_kind, external_id, identity_key, customer_name, vehicle_label, requested_service, technician, arrival_at, appointment_at, disposition, job_status, snapshot_at, local_status, local_note, local_updated_at, needs_review, flags",
          )
          .eq("shop_id", shopId)
          .eq("is_current", true)
          .order("id")
          .range(offset, offset + 499)
      : await (supabase as unknown as import("./metric-write.server").MetricWriteRpc).rpc(
          "get_public_board_rows",
          { p_shop_id: shopId, p_offset: offset, p_limit: 500 },
        );
    type LocalBoardRow = Pick<
      Database["public"]["Tables"]["shop_jobs"]["Row"],
      | "id"
      | "record_kind"
      | "external_id"
      | "identity_key"
      | "customer_name"
      | "vehicle_label"
      | "requested_service"
      | "technician"
      | "arrival_at"
      | "appointment_at"
      | "disposition"
      | "job_status"
      | "snapshot_at"
      | "local_status"
      | "local_note"
      | "local_updated_at"
      | "needs_review"
      | "flags"
    >;
    const data = result.data as LocalBoardRow[] | null;
    const error = result.error;
    if (error) throw new Error(error.message);
    rows.push(
      ...(data ?? []).map((row) => {
        const visitFields: AutoflowVisitFields = {};
        const workflowReferences: Pick<WorkflowRow, "repair_order_number" | "remote_ticket_id"> =
          {};
        return {
          ...row,
          ...visitFields,
          ...workflowReferences,
          // Local AutoFlow baselines have no versioned detail reference. Never
          // present their legacy note-derived text as a job description on outage.
          requested_service:
            row.record_kind === "job" && row.identity_key?.startsWith("autoflow:")
              ? null
              : row.requested_service,
        };
      }),
    );
    if (!data || data.length < 500) break;
  }
  const today = shopToday(timezone);
  // The selected horizon also limits local recovery when the upstream feed is unavailable.
  // Imported appointments belong to a separate source and keep their original dates.
  const localAppointmentIds = new Set(
    filterAppointmentHorizon(
      rows.filter(
        (row) => row.record_kind === "appointment" && row.identity_key?.startsWith("autoflow:"),
      ),
      today,
      timezone,
      settings.appointmentHorizonDays,
    ).map((row) => row.id),
  );
  // Explicitly paused feeds must not reappear from a local AutoFlow baseline.
  const boardRows = rows.filter(
    (row) =>
      !row.identity_key?.startsWith("autoflow:") ||
      (row.record_kind === "appointment"
        ? settings.appointmentsEnabled && localAppointmentIds.has(row.id)
        : settings.workflowEnabled && isAutoflowWorkflowRow(row)),
  );
  const split = splitBoard(boardRows, Date.now(), { date: today, timezone });
  const cacheKey = JSON.stringify([
    shopId,
    timezone,
    env["VERCEL_ENV"],
    env["AUTOFLOW_SUBDOMAIN"],
    env["AUTOFLOW_SHOP_ID"],
    env["AUTOFLOW_SHOPDESK_SHOP_ID"],
    env["AUTOFLOW_APPOINTMENTS_ENABLED"],
    env["AUTOFLOW_WEBHOOK_ENABLED"],
    env["SHOPDESK_PREVIEW_REPLAY_CAPTURE_ID"],
  ]);
  // Keep existing recovery snapshots usable when the shop retains today's defaults.
  // Alternative sources/windows receive their own scope so prior choices cannot leak.
  const appointmentCacheKey =
    settings.appointmentsEnabled &&
    settings.appointmentHorizonDays === DEFAULT_AUTOFLOW_SETTINGS.appointmentHorizonDays
      ? cacheKey
      : JSON.stringify([cacheKey, settings.appointmentsEnabled, settings.appointmentHorizonDays]);
  const workflowCacheKey =
    settings.workflowEnabled &&
    settings.serviceDescriptionsEnabled &&
    settings.descriptionSource === DEFAULT_AUTOFLOW_SETTINGS.descriptionSource
      ? cacheKey
      : JSON.stringify([
          cacheKey,
          settings.workflowEnabled,
          settings.serviceDescriptionsEnabled,
          settings.descriptionSource,
        ]);
  const appointmentPromise = appointmentCache(
    appointmentCacheKey,
    async (previous) => {
      if (!settings.appointmentsEnabled) return null;
      const diagnostics = { invalidRows: 0 };
      const rows = await loadAutoflowAppointments(
        shopId,
        timezone,
        today,
        env,
        undefined,
        diagnostics,
        previous,
        settings,
      );
      return rows === null
        ? null
        : {
            rows: filterAppointmentHorizon(
              retainObservedAppointments(
                previous,
                rows.map((row) => ({ ...row, completed_at: null })),
                today,
                timezone,
              ),
              today,
              timezone,
              settings.appointmentHorizonDays,
            ),
            invalidCount: diagnostics.invalidRows,
          };
    },
    "Autoflow appointments could not be refreshed. Showing the last available data.",
    createFeedStore(shopId, "appointments", appointmentCacheKey),
  );
  const seeds = rows.filter(isAutoflowWorkflowRow).map((row) => ({
    ...row,
    id: row.identity_key!,
    identity_key: row.identity_key!,
    external_id: row.external_id ?? "",
    flags: Array.isArray(row.flags)
      ? row.flags.filter((flag): flag is string => typeof flag === "string")
      : [],
    completed_at: null,
  }));
  const workflowResult = await workflowCache(
    workflowCacheKey,
    async (previous) => {
      if (!settings.workflowEnabled) return null;
      const diagnostics: AutoflowParseDiagnostics = { invalidRows: 0 };
      const rows = await loadAutoflowWorkflow(
        shopId,
        timezone,
        seeds,
        env,
        diagnostics,
        previous.filter(isAutoflowWorkflowRow),
        settings,
      );
      return rows === null
        ? null
        : {
            rows: rows.filter(isAutoflowWorkflowRow),
            invalidCount: diagnostics.invalidRows,
            providerEventAt: diagnostics.latestEventAt ?? null,
            providerReceivedAt: diagnostics.latestReceiptAt ?? null,
            // Inbox reads cannot prove delivery of walk-ins or missed events.
            lastReconciledAt: null,
            deliveryCompleteness: "unverified" as const,
            unresolvedCount:
              (diagnostics.unresolvedEvents ?? 0) +
              rows.filter((row) =>
                row.flags.includes("conflicting Autoflow statuses at the same time"),
              ).length,
          };
    },
    "Autoflow workflow could not be refreshed. Showing the last available data.",
    createFeedStore(shopId, "workflow", workflowCacheKey),
  );
  const appointmentResult = await appointmentPromise;
  let workflowError: string | null = null;
  let workflowSource = "imports";
  let workflowRowsAll: WorkflowRow[] = [];
  {
    const localRows = new Map(
      rows.filter(isAutoflowWorkflowRow).map((row) => [row.identity_key, row]),
    );
    const workflow =
      (
        workflowResult.rows &&
        retainVerifiedDescriptions(
          workflowResult.rows.filter(isAutoflowWorkflowRow),
          [],
          settings.descriptionSource,
        )
      )?.map((stored) => {
        // Older recovery snapshots included a completion date for billing, cancellation and Close.
        const row =
          stored.completed_at && !isWorkCompletionStatus(stored.job_status)
            ? { ...stored, completed_at: null }
            : stored;
        const local = localRows.get(row.identity_key);
        if (
          local?.local_updated_at &&
          Date.parse(local.local_updated_at) >
            (row.local_updated_at ? Date.parse(row.local_updated_at) : -Infinity)
        ) {
          return {
            ...row,
            local_status: local.local_status,
            local_note: local.local_note,
            local_updated_at: local.local_updated_at,
          };
        }
        return row;
      }) ?? null;
    if (workflow !== null) {
      workflowSource = "Autoflow";
      workflowRowsAll = workflow;
      const unfinished = workflow.filter((row) => workflowStatus(row) !== "done");
      split.jobs = [
        ...split.jobs.filter((row) => !row.identity_key?.startsWith("autoflow:")),
        ...unfinished.filter((row) => row.arrival_at !== null),
      ].sort((a, b) => (a.arrival_at ?? "").localeCompare(b.arrival_at ?? ""));
      split.jobsWithoutArrival = [
        ...split.jobsWithoutArrival.filter((row) => !row.identity_key?.startsWith("autoflow:")),
        ...unfinished.filter((row) => row.arrival_at === null),
      ];
      split.done = [
        ...split.done.filter((row) => !row.identity_key?.startsWith("autoflow:")),
        ...workflow.filter((row) => {
          if (workflowStatus(row) !== "done") return false;
          // Ready vehicles remain done while awaiting pickup. Dated Done rows
          // require provider evidence: local_updated_at also changes on note edits
          // and cannot establish when a local completion actually happened.
          if (isAwaitingPickup(row)) return true;
          const completion = row.completed_at;
          return completion !== null && shopToday(timezone, new Date(completion)) === today;
        }),
      ];
    }
  }
  workflowError = workflowResult.health.message;
  let appointmentSource = "imports";
  let appointmentError: string | null = null;
  const localAppointments = boardRows.filter((row) => row.record_kind === "appointment");
  let allAppointments: TvBoardJob[] = localAppointments;
  {
    const appointments =
      appointmentResult.rows === null
        ? null
        : filterAppointmentHorizon(
            appointmentResult.rows,
            today,
            timezone,
            settings.appointmentHorizonDays,
          );
    if (appointments !== null) {
      const independent = localAppointments.filter((row) => !isAutoflowBoardRow(row));
      const combined = [...independent, ...appointments];
      allAppointments = combined;
      const live = splitBoard(combined, Date.now(), { date: today, timezone });
      split.appointments = live.appointments;
      split.appointmentsWithoutTime = live.appointmentsWithoutTime;
      appointmentSource = "Autoflow";
    }
  }
  appointmentError = appointmentResult.health.message;

  // Feed caches and recovery snapshots remain private and shared across roles.
  // Apply settings and permissions to copies before returning rows for this member.
  const visible = <
    T extends AutoflowVisitFields & {
      id: string;
      identity_key?: string | null;
      flags?: unknown;
      record_kind?: string;
      requested_service: string | null;
      technician?: string | null;
      repair_order_number?: string | null;
      remote_ticket_id?: string | null;
      description_reference?: string | null;
    },
  >(
    records: T[],
  ): (T & { board_source: BoardSource; retained_appointment?: "omitted" | "fallback" })[] =>
    records.map((row) => {
      const isAutoflow = isAutoflowBoardRow(row);
      const details = includeCustomerDetails ? (row.autoflow_details ?? null) : null;
      if (!isAutoflow) {
        const shown = includeCustomerDetails
          ? { ...row, autoflow_details: details }
          : publicBoardRow(row);
        return { ...shown, board_source: "import" };
      }
      const shown = {
        ...row,
        service_visible:
          row.record_kind === "appointment"
            ? settings.showAppointmentReasons
            : settings.serviceDescriptionsEnabled,
        technician_visible: settings.showTechnician,
        ...(!settings.showWaitingStatus ? { wait_dropoff: null } : {}),
        ...(!settings.showTechnician && "technician" in row ? { technician: null } : {}),
        ...((
          row.record_kind === "appointment"
            ? !settings.showAppointmentReasons
            : !settings.serviceDescriptionsEnabled
        )
          ? { requested_service: null }
          : {}),
        ...(!settings.showCustomerReferences
          ? {
              // WO numbers label public board/TV work. Keep them independently of
              // private customer, vehicle and provider references.
              remote_ticket_id: null,
              description_reference: null,
            }
          : {}),
        autoflow_details: details
          ? {
              ...details,
              ...(!settings.showCustomerReferences
                ? {
                    visit_id: null,
                    appointment_id: null,
                    appointment_remote_id: null,
                    customer_id: null,
                    customer_remote_id: null,
                    vehicle_id: null,
                    vehicle_remote_id: null,
                  }
                : {}),
              questionnaire: settings.showQuestionnaire ? details.questionnaire : [],
              staff_url: settings.showInspectionLinks ? details.staff_url : null,
            }
          : null,
      };
      return {
        ...(includeCustomerDetails ? shown : publicBoardRow(shown)),
        ...(row.record_kind === "appointment" &&
          Array.isArray(row.flags) &&
          row.flags.includes(omittedAppointmentFlag) && {
            // A refresh that succeeded but isolated an invalid record is still current evidence.
            retained_appointment:
              appointmentResult.health.status === "healthy" ||
              appointmentResult.health.status === "degraded"
                ? ("omitted" as const)
                : ("fallback" as const),
          }),
        board_source: "autoflow",
      };
    });
  const visibleSplit = {
    ...split,
    appointments: visible(split.appointments),
    appointmentsWithoutTime: visible(split.appointmentsWithoutTime),
    jobs: visible(split.jobs),
    jobsWithoutArrival: visible(split.jobsWithoutArrival),
    done: visible(split.done),
  };
  const appointmentRows = visible(allAppointments);
  const workflowRows = visible(workflowRowsAll);
  const scheduleToday = buildTodaySchedule(appointmentRows, workflowRows, timezone, today);
  return {
    ...visibleSplit,
    shopId,
    refreshSeconds: settings.refreshSeconds,
    autoflowSettingsKey: JSON.stringify(settings),
    customerDetailsVisible: includeCustomerDetails,
    appointmentRows,
    workflowRows,
    feedHealth: { appointments: appointmentResult.health, workflow: workflowResult.health },
    scheduleToday,
    appointmentSource,
    appointmentError,
    workflowSource,
    workflowError,
    appointmentsToday: visibleSplit.appointments.filter(
      (row) =>
        row.appointment_at &&
        new Intl.DateTimeFormat("en-CA", {
          timeZone: timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(row.appointment_at)) === today,
    ),
    timezone,
    shopToday: today,
    fetchedAt: new Date().toISOString(),
    lastSnapshot: rows.reduce<string | null>(
      (acc, r) => (!acc || r.snapshot_at > acc ? r.snapshot_at : acc),
      null,
    ),
  };
}
