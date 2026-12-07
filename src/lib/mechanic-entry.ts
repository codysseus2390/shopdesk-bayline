import { MECHANICS, normalizeTechnicianIdentity } from "./mechanics";
import { resolvePeriod } from "./numbers-math";

export interface MechanicProductivityEntryRow {
  technician: string;
  business_date: string;
  period_scope: string | null;
  productivity_pct: number | null;
}

export function mechanicEntryRows(
  rows: readonly MechanicProductivityEntryRow[],
  previousDay: string,
  periodAnchor: string,
  activeNames: readonly string[] = MECHANICS,
): Array<MechanicProductivityEntryRow & { technician: string; period_scope: string }> {
  const labels = new Map(
    activeNames.map((name) => [normalizeTechnicianIdentity(name), name.trim()] as const),
  );
  const weekly = resolvePeriod("weekly", periodAnchor);
  const monthly = resolvePeriod("monthly", periodAnchor);
  return rows.flatMap((row) => {
    const technician = labels.get(normalizeTechnicianIdentity(row.technician));
    if (!technician) return [];
    const scope = row.period_scope ?? "daily";
    const inPeriod =
      scope === "daily"
        ? row.business_date === previousDay
        : scope === "weekly"
          ? row.business_date >= weekly.from && row.business_date <= weekly.to
          : scope === "monthly" &&
            row.business_date >= monthly.from &&
            row.business_date <= monthly.to;
    return inPeriod ? [{ ...row, technician, period_scope: scope }] : [];
  });
}
