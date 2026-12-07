import { shopToday } from "./metrics-math";
import type { WorkflowRow } from "./autoflow-workflow";

export const omittedAppointmentFlag = "appointment missing from active feed — status unconfirmed";

/** Apply the current requested window even to recovered data and oversized provider responses. */
export function filterAppointmentHorizon<T extends { appointment_at: string | null }>(
  rows: T[],
  today: string,
  timezone: string,
  horizonDays: number,
): T[] {
  const end = new Date(`${today}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + horizonDays);
  const lastDay = end.toISOString().slice(0, 10);
  return rows.filter((row) => {
    // An undated appointment remains available for staff to review.
    if (!row.appointment_at) return true;
    const day = shopToday(timezone, new Date(row.appointment_at));
    return day >= today && day <= lastDay;
  });
}

/** An active-list omission is not evidence of cancellation or check-in. Retain the
 * observed appointment for its shop day and explicitly mark its uncertain status. */
export function retainObservedAppointments(
  previous: WorkflowRow[],
  current: WorkflowRow[],
  today: string,
  timezone: string,
): WorkflowRow[] {
  const rows = new Map(current.map((row) => [row.id, row]));
  for (const row of previous) {
    if (
      !rows.has(row.id) &&
      row.appointment_at &&
      shopToday(timezone, new Date(row.appointment_at)) === today
    ) {
      rows.set(row.id, {
        ...row,
        needs_review: true,
        flags: [...new Set([...row.flags, omittedAppointmentFlag])],
      });
    }
  }
  return [...rows.values()];
}
