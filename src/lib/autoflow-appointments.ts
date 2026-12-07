import { z } from "zod";
import { autoflowId, optionalAutoflowId, type AutoflowParseDiagnostics } from "./autoflow-schema";
import {
  emptyAutoflowDetails,
  matchingAutoflowDetails,
  type AutoflowVisitFields,
  type WaitDropoff,
} from "./autoflow-visit-details";

const text = z.string().trim().nullable().optional();
const identitySchema = z.object({ id: autoflowId }).passthrough();
const entityReferencesSchema = z
  .object({ id: z.unknown().optional(), remote_id: z.unknown().optional() })
  .nullish();
const customerSchema = z
  .object({
    first_name: text,
    last_name: text,
  })
  .nullish();
const vehicleSchema = z
  .object({
    year: z.union([z.number(), z.string()]).nullish(),
    make: text,
    model: text,
  })
  .nullish();
const reasonsSchema = z.array(z.object({ title: text })).nullish();
const questionnaireSchema = z
  .array(
    z.object({
      question: z.string().trim().min(1).max(1000),
      response: z
        .string()
        .trim()
        .max(4000)
        .nullish()
        .transform((value) => value ?? null),
    }),
  )
  .nullish();

interface AppointmentFallback extends AutoflowVisitFields {
  id: string;
  appointment_at: string | null;
  customer_name: string | null;
  vehicle_label: string | null;
  requested_service: string | null;
}

/** Autoflow may omit an offset; interpret that wall time in the shop's timezone. */
export function appointmentInstant(
  value: string | null | undefined,
  timezone: string,
): string | null {
  if (!value) return null;
  if (z.string().datetime({ offset: true }).safeParse(value).success) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) return null;
  const secondsValue = value.slice(0, 19);
  const wall = Date.parse(`${value}Z`);
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 19) !== secondsValue)
    return null;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const local = (ms: number) => {
    const p = Object.fromEntries(
      formatter.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
    );
    return `${p["year"]}-${p["month"]}-${p["day"]}T${p["hour"]}:${p["minute"]}:${p["second"]}`;
  };
  let instant = wall;
  const wallSeconds = Date.parse(`${secondsValue}Z`);
  for (let i = 0; i < 3; i++) instant += wallSeconds - Date.parse(`${local(instant)}Z`);
  // DST gaps have no corresponding instant. Do not invent one.
  return local(instant) === secondsValue ? new Date(instant).toISOString() : null;
}

export function parseAutoflowAppointments(
  payload: unknown,
  timezone: string,
  fetchedAt: string,
  diagnostics?: AutoflowParseDiagnostics,
  previous: AppointmentFallback[] = [],
) {
  const parsed = z
    .object({ response_code: z.literal(200), appointments: z.array(z.unknown()) })
    .safeParse(payload);
  if (!parsed.success) throw new Error("Autoflow returned an invalid appointment list.");
  const known = new Map(previous.map((row) => [row.id, row]));
  const unique = new Map<string, ReturnType<typeof parseRow>>();
  function parseRow(raw: z.infer<typeof identitySchema>) {
    const id = `autoflow:${raw.id}`;
    const prior = known.get(id);
    const flags: string[] = [];
    let malformed = false;
    function field<S extends z.ZodTypeAny>(
      schema: S,
      value: unknown,
      label: string,
    ): { value: z.output<S> | undefined; invalid: boolean } {
      const result = schema.safeParse(value);
      if (result.success) return { value: result.data, invalid: false };
      malformed = true;
      flags.push(`${label} unreadable${prior ? " — showing last verified value" : ""}`);
      return { value: undefined, invalid: true };
    }
    const date = field(text, raw["date_time"], "appointment time");
    const customer = field(customerSchema, raw["customer"], "customer");
    const vehicle = field(vehicleSchema, raw["vehicle"], "vehicle");
    const reasons = field(reasonsSchema, raw["reason_for_visit"], "requested service");
    const wait = field(text, raw["wait_dropoff"], "waiting/drop-off preference");
    const questionnaire = field(questionnaireSchema, raw["questionnaire"], "questionnaire");
    // Identity checks must still run when a name/year/label field is unreadable.
    const customerReferences = entityReferencesSchema.safeParse(raw["customer"]);
    const vehicleReferences = entityReferencesSchema.safeParse(raw["vehicle"]);
    const priorDetails =
      prior?.autoflow_details?.appointment_id === raw.id ? prior.autoflow_details : null;
    const reference = (value: unknown, previous: string | null | undefined, label: string) => {
      const parsed = field(optionalAutoflowId, value, label);
      return parsed.invalid || parsed.value == null ? (previous ?? null) : parsed.value;
    };
    const details = {
      ...emptyAutoflowDetails(),
      appointment_id: raw.id,
      appointment_remote_id: reference(
        raw["remote_id"],
        priorDetails?.appointment_remote_id,
        "appointment reference",
      ),
      customer_id: reference(
        customerReferences.success ? customerReferences.data?.id : undefined,
        priorDetails?.customer_id,
        "customer reference",
      ),
      customer_remote_id: reference(
        customerReferences.success ? customerReferences.data?.remote_id : undefined,
        priorDetails?.customer_remote_id,
        "remote customer reference",
      ),
      vehicle_id: reference(
        vehicleReferences.success ? vehicleReferences.data?.id : undefined,
        priorDetails?.vehicle_id,
        "vehicle reference",
      ),
      vehicle_remote_id: reference(
        vehicleReferences.success ? vehicleReferences.data?.remote_id : undefined,
        priorDetails?.vehicle_remote_id,
        "remote vehicle reference",
      ),
    };
    const matchingDetails = matchingAutoflowDetails(details, priorDetails);
    details.questionnaire =
      (questionnaire.invalid || raw["questionnaire"] === undefined) && matchingDetails
        ? priorDetails!.questionnaire
        : (questionnaire.value ?? []);
    const waitDropoff: WaitDropoff = wait.invalid
      ? (prior?.wait_dropoff ?? null)
      : wait.value === "w"
        ? "waiting"
        : wait.value === "d"
          ? "drop_off"
          : null;
    const visitFields: AutoflowVisitFields = {
      wait_dropoff: waitDropoff,
      autoflow_details: details,
    };
    let appointmentAt = appointmentInstant(date.value, timezone);
    if (date.value && !appointmentAt) {
      malformed = true;
      flags.push(`appointment time unreadable${prior ? " — showing last verified value" : ""}`);
      appointmentAt = prior?.appointment_at ?? null;
    } else if (date.invalid) {
      appointmentAt = prior?.appointment_at ?? null;
    }
    if (!appointmentAt && !flags.some((flag) => flag.startsWith("appointment time unreadable")))
      flags.push("appointment time missing");
    if (malformed && diagnostics) diagnostics.invalidRows++;
    return {
      ...visitFields,
      id,
      record_kind: "appointment",
      external_id: raw.id,
      identity_key: id,
      customer_name: customer.invalid
        ? (prior?.customer_name ?? null)
        : [customer.value?.first_name, customer.value?.last_name].filter(Boolean).join(" ") || null,
      vehicle_label: vehicle.invalid
        ? (prior?.vehicle_label ?? null)
        : [vehicle.value?.year, vehicle.value?.make, vehicle.value?.model]
            .filter(Boolean)
            .join(" ") || null,
      requested_service: reasons.invalid
        ? (prior?.requested_service ?? null)
        : reasons.value
            ?.map((r) => r.title)
            .filter(Boolean)
            .join(" · ") || null,
      technician: null,
      appointment_at: appointmentAt,
      arrival_at: null,
      disposition: null,
      job_status: null,
      snapshot_at: fetchedAt,
      local_status: null,
      local_note: null,
      local_updated_at: null,
      needs_review: flags.length > 0,
      flags,
    };
  }
  for (const raw of parsed.data.appointments) {
    const result = identitySchema.safeParse(raw);
    if (!result.success) {
      if (diagnostics) diagnostics.invalidRows++;
      continue;
    }
    const row = parseRow(result.data);
    unique.set(row.id, row);
    known.set(row.id, row);
  }
  return [...unique.values()];
}
