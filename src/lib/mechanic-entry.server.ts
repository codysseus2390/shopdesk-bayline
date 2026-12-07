import { mechanicEntryRows } from "./mechanic-entry";
import { readMechanicRoster } from "./mechanic-roster";
import { dashboardMechanicNames } from "./mechanics";
import { resolvePeriod } from "./numbers-math";
import { loadDashboardProductivity } from "./numbers.server";

/** Load only the authorized numeric projection; private technician notes stay behind RLS. */
export async function loadMechanicEntryRows(
  supabase: unknown,
  shopId: string,
  previousDay: string,
  periodAnchor: string,
) {
  const weekly = resolvePeriod("weekly", periodAnchor);
  const monthly = resolvePeriod("monthly", periodAnchor);
  const periodFrom = weekly.from < monthly.from ? weekly.from : monthly.from;
  const periodTo = weekly.to > monthly.to ? weekly.to : monthly.to;
  const from = previousDay < periodFrom ? previousDay : periodFrom;
  const to = previousDay > periodTo ? previousDay : periodTo;
  const result = await loadDashboardProductivity(supabase, shopId, from, to);
  if (!result.visible) throw new Error("You do not have permission to view productivity numbers.");
  const names = dashboardMechanicNames(await readMechanicRoster(supabase, shopId));
  return mechanicEntryRows(result.data, previousDay, periodAnchor, names);
}
