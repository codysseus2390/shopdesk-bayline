import { Armchair, CircleDotDashed, KeyRound, MessageSquareMore, Package } from "lucide-react";
import { normalizeWorkflowStatus, workflowStatus, type TvBoardJob } from "@/lib/tv-board";

const WAIT_STAGES = {
  tires: { label: "Waiting on tires", Icon: CircleDotDashed },
  parts: { label: "Waiting on parts", Icon: Package },
  approval: { label: "Waiting on approval", Icon: MessageSquareMore },
} as const;

/** Public visit signals only. A parts wait never implies a tire wait. */
export function TvCustomerStatus({
  job,
}: {
  job: Pick<TvBoardJob, "wait_dropoff" | "job_status" | "local_status">;
}) {
  const preference =
    job.wait_dropoff === "waiting"
      ? { signal: "waiting", label: "Waiting", Icon: Armchair }
      : job.wait_dropoff === "drop_off"
        ? { signal: "drop_off", label: "Drop-off", Icon: KeyRound }
        : null;
  const stage = normalizeWorkflowStatus(job.job_status).match(
    /^waiting (?:on |for )?(tires|parts|approval)$/,
  )?.[1] as keyof typeof WAIT_STAGES | undefined;
  const wait = workflowStatus(job) !== "done" && stage ? WAIT_STAGES[stage] : null;
  if (!preference && !wait) return null;

  return (
    <div className="tv-customer-signals">
      {preference && (
        <span className="tv-customer-signal" data-signal={preference.signal}>
          <span className="tv-signal-icon">
            <preference.Icon aria-hidden="true" />
          </span>
          <span>{preference.label}</span>
        </span>
      )}
      {wait && (
        <span className="tv-customer-signal" data-signal={stage}>
          <span className="tv-signal-icon">
            <wait.Icon aria-hidden="true" />
          </span>
          <span>{wait.label}</span>
        </span>
      )}
    </div>
  );
}
