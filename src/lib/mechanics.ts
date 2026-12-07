export const MECHANICS = ["Dale", "Josh", "Teagen"] as const;

export type MechanicName = (typeof MECHANICS)[number];

export interface MechanicRosterRow {
  id: string;
  name: string;
  archived_at: string | null;
}

export function normalizeTechnicianIdentity(name: string): string {
  return name.trim().toLowerCase();
}

export function canonicalMechanicName(name: string): MechanicName | undefined {
  const identity = normalizeTechnicianIdentity(name);
  return MECHANICS.find((mechanic) => normalizeTechnicianIdentity(mechanic) === identity);
}

/** Active roster names. An empty table still means the legacy shop roster. */
export function dashboardMechanicNames(
  rows: readonly Pick<MechanicRosterRow, "name" | "archived_at">[],
): string[] {
  if (rows.length === 0) return [...MECHANICS];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const row of rows) {
    if (row.archived_at) continue;
    const trimmed = row.name.trim();
    const identity = normalizeTechnicianIdentity(trimmed);
    if (!identity || seen.has(identity)) continue;
    seen.add(identity);
    names.push(canonicalMechanicName(trimmed) ?? trimmed);
  }
  return names;
}

/** Weekly named lists are entry surfaces. Monthly and yearly reports keep archived history. */
export function reportIncludesArchivedMechanic(kind: "weekly" | "monthly" | "yearly"): boolean {
  return kind === "monthly" || kind === "yearly";
}
