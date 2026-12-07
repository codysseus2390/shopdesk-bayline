import { z } from "zod";
import { autoflowId } from "./autoflow-schema";

export type WaitDropoff = "waiting" | "drop_off" | null;

/** These fields are private staff context, never general service-description text. */
export const autoflowDetailsSchema = z.object({
  visit_id: autoflowId.nullable(),
  appointment_id: autoflowId.nullable(),
  appointment_remote_id: autoflowId.nullable(),
  customer_id: autoflowId.nullable(),
  customer_remote_id: autoflowId.nullable(),
  vehicle_id: autoflowId.nullable(),
  vehicle_remote_id: autoflowId.nullable(),
  questionnaire: z.array(
    z.object({
      question: z.string().trim().min(1).max(1000),
      response: z.string().max(4000).nullable(),
    }),
  ),
  staff_url: z.string().max(2000).nullable(),
});
export type AutoflowVisitDetails = z.infer<typeof autoflowDetailsSchema>;

/** Optional additions keep existing imports and older snapshots compatible. */
export interface AutoflowVisitFields {
  wait_dropoff?: WaitDropoff;
  /** Response-only flags distinguish a hidden field from missing provider data. */
  service_visible?: boolean;
  technician_visible?: boolean;
  autoflow_details?: AutoflowVisitDetails | null;
}

export function emptyAutoflowDetails(): AutoflowVisitDetails {
  return {
    visit_id: null,
    appointment_id: null,
    appointment_remote_id: null,
    customer_id: null,
    customer_remote_id: null,
    vehicle_id: null,
    vehicle_remote_id: null,
    questionnaire: [],
    staff_url: null,
  };
}

/** Missing IDs are unknown; conflicting populated IDs disallow private fallback. */
export function matchingAutoflowDetails(
  current: AutoflowVisitDetails,
  previous: AutoflowVisitDetails | null | undefined,
) {
  if (!previous) return false;
  return (
    [
      "visit_id",
      "appointment_id",
      "appointment_remote_id",
      "customer_id",
      "customer_remote_id",
      "vehicle_id",
      "vehicle_remote_id",
    ] as const
  ).every((key) => !current[key] || !previous[key] || current[key] === previous[key]);
}

/** Accept only the documented shop DVI route for this exact provider visit. */
export function validateAutoflowStaffUrl(
  value: unknown,
  subdomain: string | undefined,
  visitId: string | null | undefined,
): string | null {
  if (
    typeof value !== "string" ||
    !subdomain ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain) ||
    !visitId
  )
    return null;
  try {
    const url = new URL(value);
    if (
      value.split("?")[0] !== `https://${subdomain}.autotext.me/Admin/dvi_v3/index.php` ||
      url.protocol !== "https:" ||
      url.hostname !== `${subdomain}.autotext.me` ||
      url.username ||
      url.password ||
      url.port ||
      value.includes("#") ||
      url.hash ||
      url.pathname !== "/Admin/dvi_v3/index.php" ||
      [...url.searchParams].length !== 1 ||
      url.searchParams.get("status_id") !== visitId
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
