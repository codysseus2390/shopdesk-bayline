import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { listBoard, updateJobLocalState } from "@/lib/records.functions";
import { AppShell } from "@/components/app-shell";
import { AccessGate } from "@/components/access-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AutoflowVisitDetailsPanel, WaitDropoffBadge } from "@/components/autoflow-visit-details";
import { SyncStatusDot } from "@/components/sync-status-dot";
import { feedNotice, feedRefreshLabel } from "@/lib/board-feed-display";
import { retainBoardFeeds } from "@/lib/board-feed-retention";

export const Route = createFileRoute("/_authenticated/board")({
  head: () => ({
    meta: [
      { title: "Jobs & appointments — Bayline Hub" },
      {
        name: "description",
        content:
          "Bayline jobs and appointments from AutoFlow and imports, with local staff notes.",
      },
      { property: "og:title", content: "Jobs & appointments — Bayline Hub" },
      {
        property: "og:description",
        content: "Live job and appointment records with local notes.",
      },
    ],
  }),
  component: () => (
    <AccessGate>
      <BoardPage />
    </AccessGate>
  ),
});

/** Board data refreshes on its own so an import made on another device shows up here. */
export function useBoard() {
  const fetchBoard = useServerFn(listBoard);
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["board"],
    queryFn: async () => {
      const current = await fetchBoard();
      return retainBoardFeeds(queryClient.getQueryData<typeof current>(["board"]), current);
    },
    refetchInterval: (query) => (query.state.data?.refreshSeconds ?? 15) * 1000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}

export type BoardJob = NonNullable<ReturnType<typeof useBoard>["data"]>["jobs"][number];

export function waitingSince(arrivalAt: string | null) {
  if (!arrivalAt) return "Arrival time not recorded";
  const minutes = Math.round((Date.now() - new Date(arrivalAt).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return "Arrival time not recorded";
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `Waiting ${hours}h ${minutes % 60}m` : `Waiting ${minutes}m`;
}

function BoardPage() {
  const { data, isLoading, error } = useBoard();
  const update = useServerFn(updateJobLocalState);
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<{ id: string; status: string; note: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const now = Date.now();
  const appointmentNotice = data
    ? feedNotice("Appointments", data.feedHealth.appointments, data.timezone, now)
    : null;
  const workflowNotice = data
    ? feedNotice("Workflow", data.feedHealth.workflow, data.timezone, now)
    : null;
  const customerDetailsVisible = data?.customerDetailsVisible === true && !error;
  const displayedAppointmentIds = new Set(
    [...(data?.appointments ?? []), ...(data?.appointmentsWithoutTime ?? [])].map((job) => job.id),
  );
  const sourceAppointmentIds = new Set((data?.appointmentRows ?? []).map((job) => job.id));
  const todayAppointmentDetails = customerDetailsVisible
    ? (data?.scheduleToday ?? []).filter(
        (job) =>
          (sourceAppointmentIds.has(job.id) || job.autoflow_details?.appointment_id) &&
          !displayedAppointmentIds.has(job.id),
      )
    : [];

  async function saveLocal() {
    if (!edit) return;
    setProblem(null);
    try {
      await update({
        data: {
          jobId: edit.id,
          local_status: edit.status.trim() === "" ? null : edit.status,
          local_note: edit.note.trim() === "" ? null : edit.note,
        },
      });
      setEdit(null);
      await queryClient.invalidateQueries({ queryKey: ["board"] });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "The note was not saved.");
    }
  }

  function JobRow({ job }: { job: BoardJob }) {
    return (
      <div className="space-y-1 border-b border-border pb-3">
        <p className="font-semibold">{job.customer_name ?? "Customer not recorded"}</p>
        <p className="text-sm text-muted-foreground">
          {[
            job.vehicle_label ?? "Vehicle not recorded",
            ...(job.service_visible === false
              ? []
              : [job.requested_service ?? "Service not recorded"]),
            ...(job.technician_visible === false ? [] : [job.technician ?? "Tech not assigned"]),
          ].join(" · ")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {job.disposition && <Badge variant="secondary">{job.disposition}</Badge>}
          {job.job_status && <Badge variant="secondary">{job.job_status}</Badge>}
          {job.local_status && <Badge>{job.local_status} (in-app)</Badge>}
          <WaitDropoffBadge value={job.wait_dropoff} />
          {job.needs_review && (
            <Badge variant="outline">
              {job.job_status ? "Needs a check" : "Status unconfirmed"}
            </Badge>
          )}
          <span className="text-xs text-muted-foreground">{waitingSince(job.arrival_at)}</span>
        </div>
        {job.local_note && <p className="text-sm">In-app note: {job.local_note}</p>}
        {customerDetailsVisible && (
          <AutoflowVisitDetailsPanel
            details={job.autoflow_details}
            repairOrderNumber={job.repair_order_number ?? null}
            remoteTicketId={job.remote_ticket_id ?? null}
          />
        )}
        {job.id.startsWith("autoflow:") ? (
          <p className="text-xs text-muted-foreground">Status updates from Autoflow</p>
        ) : edit?.id === job.id ? (
          <div className="flex flex-wrap gap-2 pt-2">
            <Input
              className="max-w-40"
              placeholder="In-app status"
              value={edit.status}
              onChange={(e) => setEdit(edit ? { ...edit, status: e.target.value } : edit)}
            />
            <Input
              className="max-w-64"
              placeholder="In-app note"
              value={edit.note}
              onChange={(e) => setEdit(edit ? { ...edit, note: e.target.value } : edit)}
            />
            <Button size="sm" onClick={saveLocal}>
              Save in this app
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setEdit({ id: job.id, status: job.local_status ?? "", note: job.local_note ?? "" })
            }
          >
            Add in-app status / note
          </Button>
        )}
      </div>
    );
  }

  return (
    <AppShell
      title="Jobs & appointments"
      subtitle={
        <>
          Appointments: {data?.appointmentSource ?? "loading"} · Workflow:{" "}
          {data?.workflowSource ?? "loading"}.
          {data && (
            <>
              {" "}
              Last application refresh — appointments:{" "}
              {feedRefreshLabel(data.feedHealth.appointments, data.timezone)} · workflow:{" "}
              {feedRefreshLabel(data.feedHealth.workflow, data.timezone)}. Last import snapshot:{" "}
              {data.lastSnapshot
                ? new Date(data.lastSnapshot).toLocaleString("en-US", { timeZone: data.timezone })
                : "none yet"}
            </>
          )}
        </>
      }
    >
      {isLoading && <p className="text-muted-foreground">Loading…</p>}
      {error && (
        <p role="status" className="text-destructive">
          The board could not refresh. {data ? "Showing the last available records. " : ""}
          {error instanceof Error ? error.message : "Retrying automatically."}
        </p>
      )}
      {problem && <p className="text-destructive">{problem}</p>}

      {data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader>
              <p className="eyebrow">Schedule</p>
              <div className="flex items-center gap-2">
                <CardTitle className="font-display text-xl">Upcoming appointments</CardTitle>
                {appointmentNotice && (
                  <SyncStatusDot
                    message={appointmentNotice}
                    lastSuccessAt={data.feedHealth.appointments.lastSuccessAt}
                    now={now}
                  />
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {!error &&
                !appointmentNotice &&
                data.appointments.length === 0 &&
                data.appointmentsWithoutTime.length === 0 && (
                  <p className="text-sm text-muted-foreground">No upcoming appointment records.</p>
                )}
              {data.appointments.map((job) => (
                <div key={job.id} className="border-b border-border pb-3">
                  <p className="font-semibold">
                    {job.appointment_at
                      ? new Date(job.appointment_at).toLocaleString("en-US", {
                          timeZone: data.timezone,
                        })
                      : "Time not recorded"}{" "}
                    · {job.customer_name ?? "Customer not recorded"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {job.vehicle_label ?? "Vehicle not recorded"}
                    {job.service_visible !== false && (
                      <> · {job.requested_service ?? "Service not recorded"}</>
                    )}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <WaitDropoffBadge value={job.wait_dropoff} />
                    {job.needs_review && (
                      <Badge variant="outline">
                        {job.job_status ? "Needs a check" : "Status unconfirmed"}
                      </Badge>
                    )}
                  </div>
                  {customerDetailsVisible && (
                    <AutoflowVisitDetailsPanel details={job.autoflow_details} />
                  )}
                </div>
              ))}
              {data.appointmentsWithoutTime.length > 0 && (
                <div className="rounded-md bg-muted p-3">
                  <p className="text-sm font-semibold">Appointment time unavailable</p>
                  {data.appointmentsWithoutTime.map((job) => (
                    <div key={job.id} className="mt-2 space-y-1">
                      <p className="text-sm text-muted-foreground">
                        {job.customer_name ?? "Customer not recorded"}
                        {job.service_visible !== false && (
                          <> · {job.requested_service ?? "Service not recorded"}</>
                        )}
                        {job.needs_review && " · Status unconfirmed"}
                      </p>
                      <WaitDropoffBadge value={job.wait_dropoff} />
                      {customerDetailsVisible && (
                        <AutoflowVisitDetailsPanel details={job.autoflow_details} />
                      )}
                    </div>
                  ))}
                </div>
              )}
              {todayAppointmentDetails.length > 0 && (
                <details className="rounded-md border border-border p-3 text-sm">
                  <summary className="w-fit cursor-pointer font-semibold">
                    Today's appointment details
                  </summary>
                  <div className="mt-3 space-y-3">
                    {todayAppointmentDetails.map((job) => (
                      <div key={job.id} className="border-b border-border pb-3 last:border-0">
                        <p className="font-semibold">
                          {job.appointment_at
                            ? new Date(job.appointment_at).toLocaleString("en-US", {
                                timeZone: data.timezone,
                              })
                            : "Time not recorded"}{" "}
                          · {job.customer_name ?? "Customer not recorded"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {job.vehicle_label ?? "Vehicle not recorded"}
                          {job.service_visible !== false && (
                            <> · {job.requested_service ?? "Service not recorded"}</>
                          )}
                        </p>
                        <WaitDropoffBadge value={job.wait_dropoff} />
                        <AutoflowVisitDetailsPanel details={job.autoflow_details} />
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <p className="eyebrow">Shop floor</p>
              <div className="flex items-center gap-2">
                <CardTitle className="font-display text-xl">Unfinished job queue</CardTitle>
                {workflowNotice && (
                  <SyncStatusDot
                    message={workflowNotice}
                    lastSuccessAt={data.feedHealth.workflow.lastSuccessAt}
                    now={now}
                  />
                )}
              </div>
              <p className="text-xs text-muted-foreground">Oldest arrival first</p>
            </CardHeader>
            <CardContent className="space-y-3">
              {!error &&
                !workflowNotice &&
                data.jobs.length === 0 &&
                data.jobsWithoutArrival.length === 0 && (
                  <p className="text-sm text-muted-foreground">No unfinished job records.</p>
                )}
              {data.jobs.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
              {data.jobsWithoutArrival.length > 0 && (
                <div className="space-y-3 rounded-md bg-muted p-3">
                  <p className="text-sm font-semibold">
                    Arrival time not recorded — waiting time cannot be shown
                  </p>
                  {data.jobsWithoutArrival.map((job) => (
                    <JobRow key={job.id} job={job} />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
