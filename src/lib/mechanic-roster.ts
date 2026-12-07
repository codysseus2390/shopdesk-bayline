import type { MechanicRosterRow } from "./mechanics";

type RosterResult = {
  data: MechanicRosterRow[] | null;
  error: { code?: string; message: string } | null;
};

/** All roster rows for one shop. Callers decide active-only versus include-archived. */
export async function readMechanicRoster(
  supabase: unknown,
  shopId: string,
): Promise<MechanicRosterRow[]> {
  const sb = supabase as {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: string) => PromiseLike<RosterResult>;
      };
    };
  };
  const { data, error } = await sb
    .from("mechanics")
    .select("id, name, archived_at")
    .eq("shop_id", shopId);
  if (error) {
    const missing =
      error.code === "42P01" ||
      error.code === "PGRST205" ||
      /does not exist|schema cache/i.test(error.message);
    if (missing) return [];
    throw new Error("Could not load mechanics. Try again.");
  }
  return data ?? [];
}
