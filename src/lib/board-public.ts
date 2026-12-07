import { createHash } from "node:crypto";
/** These are designated public labels; embedded contact/vehicle identifiers fail closed. */
export function publicBoardLabel(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}|\b(?=[A-HJ-NPR-Z0-9]{0,16}[0-9])[A-HJ-NPR-Z0-9]{17}\b|(^|[^a-z])(vin|plate|license|phone|email)[\s:=#]/i.test(
    value,
  )
    ? null
    : value;
}
/** Explicit response projection: raw/import/provider payload fields never reach shared displays. */
export function publicBoardRow<T extends object>(row: T): T {
  const source = row as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of [
    "id",
    "record_kind",
    "external_id",
    "customer_name",
    "vehicle_label",
    "requested_service",
    "technician",
    "arrival_at",
    "appointment_at",
    "disposition",
    "job_status",
    "snapshot_at",
    "local_status",
    "local_updated_at",
    "needs_review",
    "completed_at",
    "repair_order_number",
    "wait_dropoff",
    "service_visible",
    "technician_visible",
  ]) {
    if (Object.hasOwn(source, key)) {
      result[key] = [
        "external_id",
        "customer_name",
        "vehicle_label",
        "requested_service",
        "technician",
        "disposition",
        "job_status",
        "local_status",
        "repair_order_number",
      ].includes(key)
        ? publicBoardLabel(source[key])
        : source[key];
    }
  }
  if (typeof result["id"] === "string" && publicBoardLabel(result["id"]) === null)
    result["id"] = "board:" + createHash("sha256").update(result["id"]).digest("hex");
  return {
    ...result,
    identity_key: result["id"],
    flags: [],
    local_note: null,
    remote_ticket_id: null,
    description_reference: null,
    autoflow_details: null,
  } as T;
}
