import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireShopAccess, requireShopPermission } from "./access.server";
import { readMechanicRoster } from "./mechanic-roster";
import { MECHANICS, normalizeTechnicianIdentity, type MechanicRosterRow } from "./mechanics";

const nameInput = z.object({
  name: z.string().trim().min(1).max(80),
});

type MechanicDbError = { code?: string; message: string };

function mechanicWriteError(error: MechanicDbError, fallback: string) {
  console.error(error.message);
  if (error.code === "23505") return new Error("That mechanic is already on the roster.");
  if (error.code === "42501" || /permission|row-level security/i.test(error.message)) {
    return new Error("You do not have permission to perform this action.");
  }
  return new Error(fallback);
}

type MechanicWrite = {
  from: (table: string) => {
    insert: (value: Record<string, unknown> | Record<string, unknown>[]) => PromiseLike<{
      data: MechanicRosterRow | null;
      error: MechanicDbError | null;
    }>;
    update: (value: Record<string, unknown>) => {
      eq: (
        column: string,
        value: string,
      ) => {
        eq: (
          column: string,
          value: string,
        ) => {
          select: (columns: string) => {
            maybeSingle: () => Promise<{
              data: { id: string } | null;
              error: MechanicDbError | null;
            }>;
          };
        };
      };
    };
  };
};

function sameMechanic(row: Pick<MechanicRosterRow, "name">, name: string) {
  return normalizeTechnicianIdentity(row.name) === normalizeTechnicianIdentity(name);
}

async function insertMechanic(
  supabase: MechanicWrite,
  shopId: string,
  userId: string,
  name: string,
) {
  const { error } = await supabase.from("mechanics").insert({
    shop_id: shopId,
    name,
    created_by: userId,
  });
  if (error) throw mechanicWriteError(error, "That mechanic could not be saved.");
}

/** The legacy names stay on the roster the first time it is stored. */
async function storedRoster(supabase: unknown, shopId: string, userId: string) {
  const sb = supabase as unknown as MechanicWrite;
  const rows = await readMechanicRoster(supabase, shopId);
  if (rows.length > 0) return rows;
  const { error } = await sb.from("mechanics").insert(
    MECHANICS.map((name) => ({
      shop_id: shopId,
      name,
      created_by: userId,
    })),
  );
  // One statement cannot commit a partial roster. 23505 means another save seeded it.
  if (error && error.code !== "23505") {
    throw mechanicWriteError(error, "The mechanic roster could not be saved.");
  }
  return readMechanicRoster(supabase, shopId);
}

export const listMechanics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    const rows = await readMechanicRoster(context.supabase, access.shopId);
    if (rows.length === 0) {
      return MECHANICS.map((name) => ({
        id: null as string | null,
        name,
        archived_at: null as string | null,
      }));
    }
    return rows.map((row) => ({
      id: row.id as string | null,
      name: row.name,
      archived_at: row.archived_at,
    }));
  });

export const addMechanic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => nameInput.parse(input))
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    const sb = context.supabase as unknown as MechanicWrite;
    const rows = await storedRoster(context.supabase, access.shopId, context.userId);
    const existing = rows.find((row) => sameMechanic(row, data.name));
    if (existing?.archived_at) throw new Error("That mechanic is archived. Restore them instead.");
    if (existing) throw new Error("That mechanic is already on the roster.");
    await insertMechanic(sb, access.shopId, context.userId, data.name);
    return { ok: true as const, name: data.name, archived_at: null };
  });

/** Owner or Admin, the same role check as the other owner/admin-only staff actions. */
async function requireOwnerOrAdmin(supabase: unknown, userId: string) {
  const access = await requireShopAccess(supabase, userId);
  if (access.role !== "owner" && access.role !== "manager") {
    throw new Error("Only the owner and admins can archive or restore mechanics.");
  }
  return access;
}

export const archiveMechanic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => nameInput.parse(input))
  .handler(async ({ data, context }) => {
    const access = await requireOwnerOrAdmin(context.supabase, context.userId);
    const rows = await storedRoster(context.supabase, access.shopId, context.userId);
    const existing = rows.find((row) => sameMechanic(row, data.name));
    if (!existing) throw new Error("That mechanic is not on the roster.");
    if (existing.archived_at)
      return { ok: true as const, name: existing.name, archived_at: existing.archived_at };
    const { data: updated, error } = await (context.supabase as unknown as MechanicWrite)
      .from("mechanics")
      .update({ archived_by: context.userId })
      .eq("id", existing.id)
      .eq("shop_id", access.shopId)
      .select("id")
      .maybeSingle();
    if (error) throw mechanicWriteError(error, "That mechanic could not be archived.");
    if (!updated?.id) throw new Error("That mechanic could not be archived.");
    return { ok: true as const, name: existing.name };
  });

export const restoreMechanic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => nameInput.parse(input))
  .handler(async ({ data, context }) => {
    const access = await requireOwnerOrAdmin(context.supabase, context.userId);
    const rows = await readMechanicRoster(context.supabase, access.shopId);
    const existing = rows.find((row) => sameMechanic(row, data.name));
    if (!existing?.archived_at) throw new Error("That mechanic is not archived.");
    const { data: updated, error } = await (context.supabase as unknown as MechanicWrite)
      .from("mechanics")
      .update({ archived_by: null })
      .eq("id", existing.id)
      .eq("shop_id", access.shopId)
      .select("id")
      .maybeSingle();
    if (error) throw mechanicWriteError(error, "That mechanic could not be restored.");
    if (!updated?.id) throw new Error("That mechanic could not be restored.");
    return { ok: true as const, name: existing.name, archived_at: null };
  });
