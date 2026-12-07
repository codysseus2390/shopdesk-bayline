import { readAutoflow } from "./autoflow.server";
import { parseAutoflowAppointments } from "./autoflow-appointments";
import { filterAppointmentHorizon } from "./autoflow-appointment-history";
import { DEFAULT_AUTOFLOW_SETTINGS, type AutoflowSettings } from "./autoflow-settings";

/** Called only after approved membership is established by listBoard. */
export async function loadAutoflowAppointments(
  shopId: string,
  timezone: string,
  today: string,
  env: Record<string, string | undefined> = process.env,
  read: typeof readAutoflow = readAutoflow,
  diagnostics?: { invalidRows: number },
  previous: Parameters<typeof parseAutoflowAppointments>[4] = [],
  settings: AutoflowSettings = DEFAULT_AUTOFLOW_SETTINGS,
) {
  if (!settings.appointmentsEnabled) return null;
  if (env["AUTOFLOW_APPOINTMENTS_ENABLED"] !== "true") return null;
  // A credential is bound to exactly one ShopDesk shop per deployment.
  if (shopId !== env["AUTOFLOW_SHOPDESK_SHOP_ID"]) return null;
  const end = new Date(`${today}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + settings.appointmentHorizonDays);
  const payload = await read(
    {
      resource: "appointments",
      start: `${today}T00:00:00`,
      end: `${end.toISOString().slice(0, 10)}T23:59:59`,
    },
    env,
  );
  return filterAppointmentHorizon(
    parseAutoflowAppointments(payload, timezone, new Date().toISOString(), diagnostics, previous),
    today,
    timezone,
    settings.appointmentHorizonDays,
  );
}
