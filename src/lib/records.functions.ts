import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { normalizeRows } from "./import-records";
import { assertShopPermission, requireShopPermission } from "./access.server";

export const listInventory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ search: z.string().max(120).default("") }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "view_dashboard");
    let query = context.supabase
      .from("inventory_items")
      .select(
        "id, external_id, description, brand, size, quantity, price, cost, snapshot_date, needs_review, flags",
      )
      .eq("shop_id", access.shopId)
      .order("snapshot_date", { ascending: false })
      .limit(200);
    if (data.search.trim()) {
      const term = `%${data.search.trim()}%`;
      query = query.or(`description.ilike.${term},brand.ilike.${term},size.ilike.${term}`);
    }
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const listCustomers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ search: z.string().max(120).default("") }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(
      context.supabase,
      context.userId,
      "view_customer_details",
    );
    let query = context.supabase
      .from("customers")
      .select(
        "id, external_id, name, phone, email, first_seen_at, needs_review, flags, vehicles(id, year, make, model, vin, plate, needs_review)",
      )
      .eq("shop_id", access.shopId)
      .order("name", { ascending: true })
      .limit(200);
    if (data.search.trim()) {
      const term = `%${data.search.trim()}%`;
      query = query.or(`name.ilike.${term},phone.ilike.${term},email.ilike.${term}`);
    }
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const listBoard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "view_dashboard");
    const { loadBoardData } = await import("./board-data.server");
    return loadBoardData(
      context.supabase,
      access.shopId,
      access.timezone,
      access.permissions.view_customer_details,
    );
  });

/** Local-only status and note. Never written back to TireShop. */
export const updateJobLocalState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        jobId: z.string().uuid(),
        local_status: z.string().max(60).nullable(),
        local_note: z.string().max(500).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "edit_records");
    assertShopPermission(access, "view_customer_details");
    const { data: updated, error } = await context.supabase
      .from("shop_jobs")
      .update({
        local_status: data.local_status,
        local_note: data.local_note,
        local_updated_by: context.userId,
        local_updated_at: new Date().toISOString(),
      })
      .eq("id", data.jobId)
      .eq("shop_id", access.shopId)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("The job was not found or could not be changed.");
    return { ok: true };
  });

const itemSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));

/**
 * Saves reviewed rows from an import into inventory / customers / job snapshots.
 *
 * The whole save runs inside one database function so it either fully commits or
 * changes nothing. That function locks the import row, checks the signed-in user
 * belongs to the import's shop, refuses an import that was already accepted or
 * rejected, keeps previous snapshots as history, carries staff notes forward and
 * leaves records that were not in this file untouched.
 */
export const acceptImportRecords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        importId: z.string().uuid(),
        kind: z.enum(["inventory", "jobs", "appointments", "customers"]),
        snapshot_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        items: z.array(itemSchema).min(1).max(500),
        /** imports.extraction_revision the approver reviewed; a later re-read makes it stale (IX007). */
        extractionRevision: z.number().int().nonnegative(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "approve_imports");
    assertShopPermission(access, "edit_records");
    assertShopPermission(access, "view_customer_details");
    const { data: imported, error: readError } = await context.supabase
      .from("imports")
      .select("id")
      .eq("id", data.importId)
      .eq("shop_id", access.shopId)
      .single();
    if (readError || !imported) throw new Error("The import could not be accessed.");
    const rows = normalizeRows(data.kind, data.items, data.importId);
    const sb = context.supabase as unknown as import("./metric-write.server").MetricWriteRpc;
    const { data: result, error } = await sb.rpc("accept_import_records", {
      p_import_id: data.importId,
      p_kind: data.kind,
      p_snapshot_date: data.snapshot_date,
      p_rows: rows,
      p_extraction_revision: data.extractionRevision,
    });
    // IX007 carries a plain-language message: the import was read again after this review.
    if (error) throw new Error(error.message);
    const summary = (result ?? {}) as { saved?: number; needs_review?: number };
    if (
      !Number.isInteger(summary.saved) ||
      summary.saved !== rows.length ||
      !Number.isInteger(summary.needs_review)
    )
      throw new Error(
        "The saved import result could not be verified. Review its status before retrying.",
      );
    return { saved: summary.saved!, needsReview: summary.needs_review! };
  });
