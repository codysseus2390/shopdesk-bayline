import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireShopPermission } from "@/lib/access.server";

export const OWNER_EMAIL = "viewer@example.invalid";

export interface ShopContext {
  shopExists: boolean;
  isOwnerEmail: boolean;
  email: string | null;
  shop: { id: string; name: string; timezone: string } | null;
  membership: { role: string; status: string } | null;
  /** People waiting for approval. Only counted for the owner and managers. */
  pendingCount: number;
}

export const getShopContext = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ShopContext> => {
    const { supabase, userId } = context;
    const { trustedIdentity } = await import("@/lib/owner.server");
    const identity = await trustedIdentity(userId);
    const email = identity.email;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count } = await supabaseAdmin
      .from("shops")
      .select("id", { count: "exact", head: true });

    const { data: membership } = await supabase
      .from("shop_members")
      .select("role, status, shop_id")
      .eq("user_id", userId)
      .maybeSingle();

    let shop: ShopContext["shop"] = null;
    if (membership?.status === "approved") {
      const { data } = await supabase
        .from("shops")
        .select("id, name, timezone")
        .eq("id", membership.shop_id)
        .maybeSingle();
      shop = data ?? null;
    }

    let pendingCount = 0;
    if (
      membership?.status === "approved" &&
      (membership.role === "owner" || membership.role === "manager")
    ) {
      const { count: pending } = await supabase
        .from("shop_members")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", membership.shop_id)
        .eq("status", "pending");
      pendingCount = pending ?? 0;
    }

    return {
      shopExists: (count ?? 0) > 0,
      isOwnerEmail: identity.isOwner,
      email,
      shop,
      membership: membership ? { role: membership.role, status: membership.status } : null,
      pendingCount,
    };
  });

/**
 * Only the verified owner email may create the shop, and only once.
 * The shop and its owner membership are created together by one database routine that
 * re-verifies auth.uid() plus the confirmed owner email, takes a lock against races, and
 * is safe to retry (a half-finished setup is repaired rather than duplicated).
 */
export const claimShop = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ name: z.string().min(2).max(120) }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { trustedIdentity } = await import("@/lib/owner.server");
    const identity = await trustedIdentity(userId);
    if (!identity.isOwner) {
      throw new Error(
        "Only the shop owner account with a confirmed email address can set up the shop.",
      );
    }

    const { data: shopId, error } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc("bootstrap_shop", { p_name: data.name });
    if (error) throw new Error(error.message);
    if (!shopId)
      throw new Error("Shop setup did not complete. Nothing was saved — please try again.");

    return { shopId: shopId as string };
  });

/**
 * Records a staff access request. One database routine decides the outcome: an
 * employee the owner or a manager already added is approved straight away, anyone
 * else is left pending until an admin approves them.
 */
export const requestAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (
      context.supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc("request_shop_access");
    if (error) throw new Error(error.message);
    return (data ?? { status: "pending" }) as { status: string };
  });

export const listMembers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    const { data, error } = await context.supabase
      .from("shop_members")
      .select("id, email, role, status, requested_at, decided_at, user_id")
      .eq("shop_id", access.shopId)
      .order("requested_at", { ascending: true });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

/** Pre-authorised employees who have not signed in yet. */
export const listInvites = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    const { data, error } = await context.supabase
      .from("staff_invites")
      .select("id, email, role, created_at, claimed_at")
      .eq("shop_id", access.shopId)
      .is("claimed_at", null)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

/**
 * Adds an employee by email. Effective staff administration is enforced in
 * the database. Only the owner or an admin can invite an Admin. Nothing is
 * emailed and no password is created here.
 */
export const addStaffMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ email: z.string().email().max(200), role: z.enum(["manager", "staff", "display"]) })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    if (data.role === "manager" && access.role !== "owner" && access.role !== "manager")
      throw new Error("Only the owner and admins can assign the Admin role.");
    if (access.role !== "owner") {
      const normalized = data.email.trim().toLowerCase();
      const { data: privileged, error: lookupError } = await context.supabase
        .from("shop_members")
        .select("role, email")
        .eq("shop_id", access.shopId)
        .in("role", ["owner", "manager"]);
      if (lookupError) throw new Error(lookupError.message);
      const blocked = (privileged ?? []).some((row) => {
        const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
        return email === normalized && (row.role === "owner" || row.role === "manager");
      });
      if (blocked) throw new Error("Only the owner can change an Owner or Admin account.");
    }
    const { data: result, error } = await (
      context.supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc("add_staff_member_to_shop", {
      p_shop_id: access.shopId,
      p_email: data.email,
      p_role: data.role,
    });
    if (error) throw new Error(error.message);
    return (result ?? { status: "invited" }) as { status: "approved" | "invited" };
  });

export const decideMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        memberId: z.string().uuid(),
        status: z.enum(["approved", "revoked"]),
        role: z.enum(["manager", "staff", "display"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    const { data: member, error: readError } = await context.supabase
      .from("shop_members")
      .select("user_id, role")
      .eq("id", data.memberId)
      .eq("shop_id", access.shopId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    // The role is always written explicitly so approving a request can never carry
    // over an escalated role. Callers cannot decide their own row. Only the owner
    // can change an existing Admin. The owner row stays unchanged.
    const callerIsOwner = access.role === "owner";
    const callerIsOwnerOrAdmin = callerIsOwner || access.role === "manager";
    const nextRole = data.role ?? "staff";
    if (!member || member.role === "owner")
      throw new Error("That employee is unavailable or cannot be changed.");
    if (member.user_id === context.userId) throw new Error("You cannot change your own role.");
    if (member.role === "manager" && !callerIsOwner)
      throw new Error("Only the owner can change an Admin's role.");
    if (nextRole === "manager" && !callerIsOwnerOrAdmin)
      throw new Error("Only the owner and admins can assign the Admin role.");
    let update = context.supabase
      .from("shop_members")
      .update({
        status: data.status,
        role: nextRole,
        decided_at: new Date().toISOString(),
        decided_by: context.userId,
      })
      .eq("id", data.memberId)
      .eq("shop_id", access.shopId)
      .neq("user_id", context.userId)
      .neq("role", "owner");
    if (!callerIsOwner) update = update.neq("role", "manager");
    const { data: updated, error } = await update.select("id").maybeSingle();

    if (error) throw new Error(error.message);
    if (!updated?.id) throw new Error("That employee is unavailable or cannot be changed.");
    return { ok: true };
  });

/**
 * Effective staff administration permits role changes below Admin. Callers cannot
 * change their own role. Only the owner or an admin can assign Admin, and only the
 * owner can change an existing Admin. The owner row stays unchanged.
 */
export const setMemberRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ memberId: z.string().uuid(), role: z.enum(["manager", "staff", "display"]) })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const access = await requireShopPermission(context.supabase, context.userId, "manage_staff");
    const { data: member, error: readError } = await context.supabase
      .from("shop_members")
      .select("user_id, role")
      .eq("id", data.memberId)
      .eq("shop_id", access.shopId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    const callerIsOwner = access.role === "owner";
    const callerIsOwnerOrAdmin = callerIsOwner || access.role === "manager";
    if (!member || member.role === "owner")
      throw new Error("That employee is unavailable or cannot be changed.");
    if (member.user_id === context.userId) throw new Error("You cannot change your own role.");
    if (member.role === "manager" && !callerIsOwner)
      throw new Error("Only the owner can change an Admin's role.");
    if (data.role === "manager" && !callerIsOwnerOrAdmin)
      throw new Error("Only the owner and admins can assign the Admin role.");
    let update = context.supabase
      .from("shop_members")
      .update({ role: data.role, decided_at: new Date().toISOString(), decided_by: context.userId })
      .eq("id", data.memberId)
      .eq("shop_id", access.shopId)
      .neq("user_id", context.userId)
      .neq("role", "owner");
    if (!callerIsOwner) update = update.neq("role", "manager");
    const { data: updated, error } = await update.select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated?.id) throw new Error("That employee is unavailable or cannot be changed.");
    return { ok: true };
  });

/**
 * Lets an authorized staff administrator set an employee's sign-in email or password.
 *
 * The caller must have staff administration for the same shop. This path never changes
 * the caller's own sign-in. Only the owner can change an admin's sign-in, and nobody
 * else can change the owner's. Only after those checks does the privileged auth client
 * run the change, and the result is written to the shop's audit history.
 */
export const setMemberCredentials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        memberId: z.string().uuid(),
        email: z.string().email().max(200).optional(),
        password: z.string().min(10).max(72).optional(),
      })
      .refine((v) => Boolean(v.email || v.password), {
        message: "Enter a new email address or a new password.",
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: member, error: readError } = await context.supabase
      .from("shop_members")
      .select("id, user_id, role, status, shop_id, email")
      .eq("id", data.memberId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!member || member.status !== "approved")
      throw new Error("That employee is not approved for this shop.");

    const access = await requireShopPermission(
      context.supabase,
      context.userId,
      "manage_staff",
      member.shop_id,
    );

    if (member.user_id === context.userId)
      throw new Error("You cannot change your own sign-in details.");
    if (member.role === "owner")
      throw new Error("The owner's sign-in details can only be changed by the owner.");
    if (member.role === "manager" && access.role !== "owner")
      throw new Error("Only the owner can change an admin's sign-in details.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const payload: { email?: string; password?: string; email_confirm?: boolean } = {};
    if (data.email) {
      payload.email = data.email;
      payload.email_confirm = true;
    }
    if (data.password) payload.password = data.password;

    const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(
      member.user_id,
      payload,
    );
    if (authError) throw new Error(authError.message);

    if (data.email) {
      // Auth and membership are separate systems. Only the verified email is synced here;
      // raw membership policies continue protecting the owner role and other identity fields.
      const { data: synced, error: syncError } = await supabaseAdmin
        .from("shop_members")
        .update({ email: data.email })
        .eq("id", member.id)
        .eq("shop_id", member.shop_id)
        .eq("user_id", member.user_id)
        .eq("status", "approved")
        .select("id")
        .maybeSingle();
      if (syncError || synced?.id !== member.id)
        throw new Error(
          "The sign-in details changed, but the shop email could not be synchronized. Check the employee account before retrying.",
        );
    }

    await (
      context.supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ error: { message: string } | null }>;
      }
    ).rpc("log_audit_event", {
      p_action: "staff.credentials_changed",
      p_target: member.id,
      // The password itself is never recorded — only that it was replaced.
      p_detail: {
        previous_email: member.email,
        new_email: data.email ?? null,
        password_changed: Boolean(data.password),
      },
    });

    return { ok: true };
  });
