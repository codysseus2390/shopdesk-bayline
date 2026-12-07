import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { TV_STATUS_LABEL, type TvStatus } from "./tv-status";
import { boardRecordKey, tvTime, workflowStatus, type TvBoardJob } from "@/lib/tv-board";
import { humanizeCheckin } from "@/lib/tv-display";
import { TvCustomerStatus } from "./tv-customer-status";
import { Glyph } from "./tv-marks";

const STATUS_COPY: Record<
  TvStatus,
  {
    title: string;
    caption: string;
    tone: "orange" | "steel" | "green";
    glyph: "shop" | "upcoming" | "done";
  }
> = {
  in_shop: { title: "In Shop", caption: "Vehicles being serviced", tone: "orange", glyph: "shop" },
  upcoming: { title: "Upcoming", caption: "Next in line", tone: "steel", glyph: "upcoming" },
  done: { title: "Done", caption: "Awaiting pickup", tone: "green", glyph: "done" },
};

const PILL: Record<TvStatus, string> = {
  in_shop: "In shop",
  upcoming: "Upcoming",
  done: "Done",
};

/** Scroll a column that overflows, and pause at each end. Reduced motion stays put. */
function ColumnBody({
  children,
  label,
  paused,
}: {
  children: ReactNode;
  label: string;
  paused: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState(false);
  const direction = useRef(1);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setFade(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [children]);
  useEffect(() => {
    if (paused) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let previous = 0;
    let holdUntil = 0;
    let position = ref.current?.scrollTop ?? 0;
    const step = (time: number) => {
      const node = ref.current;
      const delta = previous ? Math.min(time - previous, 100) : 0;
      previous = time;
      if (node && !reducedMotion.matches && time >= holdUntil) {
        const max = node.scrollHeight - node.clientHeight;
        if (max > 1) {
          position = Math.max(0, Math.min(max, position + direction.current * delta * 0.018));
          node.scrollTop = position;
          if (position <= 0 || position >= max) {
            direction.current *= -1;
            holdUntil = time + 2000;
          }
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [paused]);
  return (
    <div className={fade ? "tvx-col-body has-fade" : "tvx-col-body"}>
      <div ref={ref} className="tvx-col-scroll" aria-label={label} tabIndex={0}>
        {children}
      </div>
    </div>
  );
}

function ServiceDescription({
  job,
}: {
  job: Pick<TvBoardJob, "requested_service" | "repair_order_number" | "service_visible">;
}) {
  const workOrder = job.repair_order_number?.trim();
  const hasWorkOrder = Boolean(workOrder && workOrder !== "0");
  const showService = job.service_visible !== false;
  if (!hasWorkOrder && !showService) return null;
  return (
    <p className="tv-customer-service tvx-meta">
      {hasWorkOrder && <span className="tvx-wo">WO #{workOrder}</span>}
      {showService &&
        (job.requested_service ? (
          <span className="svc">{job.requested_service}</span>
        ) : (
          <span className="no-svc">No service yet</span>
        ))}
    </p>
  );
}

function CustomerCard({
  job,
  status,
  now,
  timezone,
}: {
  job: TvBoardJob;
  status: TvStatus;
  now: number;
  timezone: string;
}) {
  const checkedIn = Boolean(job.arrival_at);
  return (
    <article className="tvx-vcard" data-status={status}>
      <div className="tvx-vcard-top">
        <h3 className="tvx-name">{job.customer_name ?? "Customer not recorded"}</h3>
        <span className="tvx-pill">{PILL[status]}</span>
      </div>
      <p className="tvx-vehicle">{job.vehicle_label ?? "Vehicle not recorded"}</p>
      <ServiceDescription job={job} />
      <TvCustomerStatus job={job} />
      {(job.retained_appointment || (job.needs_review && !job.job_status)) && (
        <p className="tvx-review">Status unconfirmed</p>
      )}
      {status !== "done" && !job.retained_appointment && (
        <p className="tvx-time">
          {!job.arrival_at && job.record_kind !== "appointment" ? (
            "Check-in time not recorded"
          ) : checkedIn ? (
            `${humanizeCheckin(job.arrival_at, now)} since check-in`
          ) : (
            <>
              {humanizeCheckin(job.arrival_at, now)}
              {job.appointment_at && <span> · {tvTime(job.appointment_at, timezone)}</span>}
            </>
          )}
        </p>
      )}
    </article>
  );
}

function EmptyColumn({
  tone,
  glyph,
  message,
}: {
  tone: "orange" | "steel" | "green";
  glyph: "shop" | "upcoming" | "done" | "calendar";
  message: string;
}) {
  return (
    <div className="tvx-empty">
      <div className="tvx-empty-icon">
        <Glyph name={glyph} tone={tone} />
      </div>
      <p>{message}</p>
    </div>
  );
}

function ScheduleTime({ iso, timezone }: { iso: string | null; timezone: string }) {
  const stamp = tvTime(iso, timezone);
  const [time, meridiem] = stamp.split(/\s+/);
  if (!meridiem) return <div className="tvx-slot-time">{stamp}</div>;
  return (
    <div className="tvx-slot-time">
      {time}
      <span>{meridiem.toLowerCase()}</span>
    </div>
  );
}

export function TvShopScreen({
  rows,
  appointmentsWithoutTime,
  nextUp,
  done,
  timezone,
  now,
  paused,
  workflowUnavailable,
  scheduleUnavailable,
}: {
  rows: TvBoardJob[];
  appointmentsWithoutTime: TvBoardJob[];
  nextUp: TvBoardJob[];
  done: TvBoardJob[];
  timezone: string;
  now: number;
  paused: boolean;
  workflowUnavailable: boolean;
  scheduleUnavailable: boolean;
}) {
  const scheduled = new Set(rows.map(boardRecordKey));
  const unconfirmed = nextUp.filter(
    (job) => workflowStatus(job) === "unconfirmed" && !scheduled.has(boardRecordKey(job)),
  );
  const columns: { status: TvStatus; jobs: TvBoardJob[] }[] = [
    { status: "upcoming", jobs: nextUp.filter((job) => workflowStatus(job) === "upcoming") },
    { status: "in_shop", jobs: nextUp.filter((job) => workflowStatus(job) === "in_shop") },
    { status: "done", jobs: done },
  ];
  return (
    <div className="tvx-board" data-paused={paused}>
      {columns.map(({ status, jobs }) => {
        const copy = STATUS_COPY[status];
        const unavailable = workflowUnavailable || (status === "upcoming" && scheduleUnavailable);
        return (
          <section
            key={status}
            className={`tvx-col ${copy.tone}`}
            aria-label={TV_STATUS_LABEL[status]}
          >
            <div className="tvx-col-head">
              <div className="tvx-glyph">
                <Glyph name={copy.glyph} tone={copy.tone} />
              </div>
              <div>
                <h2 className="tvx-col-title">{copy.title}</h2>
                <p className="tvx-col-sub">{copy.caption}</p>
              </div>
            </div>
            <ColumnBody paused={paused} label={`${TV_STATUS_LABEL[status]} customers`}>
              {jobs.map((job) => (
                <CustomerCard
                  key={boardRecordKey(job)}
                  job={job}
                  status={status}
                  now={now}
                  timezone={timezone}
                />
              ))}
              {jobs.length === 0 && (
                <EmptyColumn
                  tone={copy.tone}
                  glyph={copy.glyph}
                  message={
                    unavailable
                      ? "Current visits cannot be confirmed. Retrying automatically."
                      : status === "done"
                        ? "No vehicles awaiting pickup."
                        : status === "in_shop"
                          ? "No vehicles in shop right now."
                          : "Nothing up next"
                  }
                />
              )}
            </ColumnBody>
          </section>
        );
      })}
      <section className="tvx-col orange" aria-label="Today's schedule">
        <div className="tvx-col-head">
          <div className="tvx-glyph">
            <Glyph name="calendar" tone="orange" />
          </div>
          <div>
            <h2 className="tvx-col-title">Today's schedule</h2>
            <p className="tvx-col-sub">Today · Shop time</p>
          </div>
        </div>
        <ColumnBody paused={paused} label="Appointment schedule">
          {rows.length === 0 && appointmentsWithoutTime.length === 0 && (
            <EmptyColumn
              tone="orange"
              glyph="calendar"
              message={
                scheduleUnavailable
                  ? "Today's schedule cannot be confirmed. Retrying automatically."
                  : "No appointments today"
              }
            />
          )}
          {rows.map((job) => (
            <div
              key={boardRecordKey(job)}
              className="tvx-slot"
              data-in-shop={job.arrival_at !== null}
            >
              <ScheduleTime iso={job.appointment_at} timezone={timezone} />
              <div>
                <h3 className="tvx-slot-name">{job.customer_name ?? "Customer not recorded"}</h3>
                <div className="tvx-slot-car">{job.vehicle_label ?? "Vehicle not recorded"}</div>
                <ServiceDescription job={job} />
                <TvCustomerStatus job={job} />
                {job.arrival_at !== null && <p className="tvx-slot-flag">In shop</p>}
                {job.retained_appointment ? (
                  <p className="tvx-review">Status unconfirmed · Missing from active feed</p>
                ) : (
                  (workflowStatus(job) === "unconfirmed" ||
                    (job.needs_review && !job.job_status)) && (
                    <p className="tvx-review">Status unconfirmed</p>
                  )
                )}
              </div>
            </div>
          ))}
          {unconfirmed.length > 0 && (
            <div aria-label="Visits with unconfirmed status">
              <p className="tvx-unconfirmed">Visits with unconfirmed status</p>
              {unconfirmed.map((job) => (
                <p className="tvx-slot-name" key={boardRecordKey(job)}>
                  {job.customer_name ?? "Customer not recorded"} ·{" "}
                  {job.vehicle_label ?? "Vehicle not recorded"}
                </p>
              ))}
            </div>
          )}
          {appointmentsWithoutTime.length > 0 && (
            <div aria-label="Appointments with unconfirmed dates or times">
              <p className="tvx-unconfirmed">Date or time unavailable · please verify</p>
              {appointmentsWithoutTime.map((job) => (
                <div key={boardRecordKey(job)} className="tvx-slot">
                  <div className="tvx-slot-time">
                    —<span>time</span>
                  </div>
                  <div>
                    <h3 className="tvx-slot-name">
                      {job.customer_name ?? "Customer not recorded"}
                    </h3>
                    <div className="tvx-slot-car">
                      {job.vehicle_label ?? "Vehicle not recorded"}
                    </div>
                    <ServiceDescription job={job} />
                    <TvCustomerStatus job={job} />
                    {job.needs_review && <p className="tvx-review">Status unconfirmed</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </ColumnBody>
      </section>
    </div>
  );
}
