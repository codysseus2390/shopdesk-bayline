import type { AutoflowVisitDetails, WaitDropoff } from "@/lib/autoflow-visit-details";

export function WaitDropoffBadge({
  value,
  tv = false,
}: {
  value: WaitDropoff | undefined;
  tv?: boolean;
}) {
  const label = value === "waiting" ? "Waiting" : value === "drop_off" ? "Drop-off" : null;
  if (!label) return null;
  return (
    <span
      className={
        tv
          ? "inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-orange-300/40 bg-orange-300/10 px-2 py-0.5 text-xs font-semibold text-orange-200"
          : "inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"
      }
    >
      {label}
    </span>
  );
}

/** Only the staff board renders private customer responses and provider references. */
export function AutoflowVisitDetailsPanel({
  details,
  repairOrderNumber,
  remoteTicketId,
}: {
  details: AutoflowVisitDetails | null | undefined;
  repairOrderNumber?: string | null;
  remoteTicketId?: string | null;
}) {
  if (!details) return null;
  const references = [
    ["Visit ID", details.visit_id],
    ["Repair order number", repairOrderNumber],
    ["Ticket remote ID", remoteTicketId],
    ["Appointment ID", details.appointment_id],
    ["Appointment remote ID", details.appointment_remote_id],
    ["Customer ID", details.customer_id],
    ["Customer remote ID", details.customer_remote_id],
    ["Vehicle ID", details.vehicle_id],
    ["Vehicle remote ID", details.vehicle_remote_id],
  ].filter(([, value]) => Boolean(value));
  if (!references.length && !details.questionnaire.length && !details.staff_url) return null;
  return (
    <details className="pt-1 text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer font-semibold">AutoFlow details</summary>
      <div className="mt-2 space-y-3 rounded-md border border-border bg-muted/30 p-3">
        {details.questionnaire.length > 0 && (
          <section aria-label="Customer responses">
            <h4 className="mb-1 font-semibold text-foreground">Customer responses</h4>
            <dl className="space-y-2">
              {details.questionnaire.map(({ question, response }, index) => (
                <div key={index}>
                  <dt className="break-words font-medium text-foreground">{question}</dt>
                  <dd className="whitespace-pre-wrap break-words">
                    {response ?? "Response not recorded"}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {references.length > 0 && (
          <section aria-label="AutoFlow references">
            <h4 className="mb-1 font-semibold text-foreground">AutoFlow references</h4>
            <dl className="space-y-1">
              {references.map(([label, value]) =>
                value ? (
                  <div key={label} className="flex flex-wrap gap-x-2">
                    <dt>{label}:</dt>
                    <dd className="break-all font-medium text-foreground">{value}</dd>
                  </div>
                ) : null,
              )}
            </dl>
          </section>
        )}
        {details.staff_url && (
          <a
            href={details.staff_url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="inline-block font-semibold text-primary underline-offset-2 hover:underline"
          >
            Open in AutoFlow
          </a>
        )}
      </div>
    </details>
  );
}
