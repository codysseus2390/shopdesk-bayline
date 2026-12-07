import {
  APP_ROLES,
  resolvePermissions,
  type AppRole,
  type PermissionKey,
  type PermissionOverride,
} from "@/lib/permissions";

type QueryResult = { data: unknown; error: { message: string } | null };
interface AccessQuery extends PromiseLike<QueryResult> {
  select(columns: string): AccessQuery;
  eq(column: string, value: string): AccessQuery;
  maybeSingle(): PromiseLike<QueryResult>;
}
interface AccessClient {
  from(table: string): AccessQuery;
}
/** Preserve fixed access errors when a transport rejects instead of returning an error result. */
async function accessQuery(
  request: () => PromiseLike<QueryResult>,
  message: string,
): Promise<QueryResult> {
  try {
    return await request();
  } catch {
    throw new Error(message);
  }
}
export interface ShopAccess {
  shopId: string;
  role: AppRole;
  timezone: string;
  overrides: PermissionOverride[];
  permissions: Record<PermissionKey, boolean>;
}

/** Resolve only the caller's approved shop; ambiguous membership fails closed. */
export async function requireShopAccess(
  supabase: unknown,
  userId: string,
  shopId?: string,
): Promise<ShopAccess> {
  const sb = supabase as AccessClient;
  const { data, error } = await accessQuery(() => {
    let query = sb
      .from("shop_members")
      .select("shop_id, role, status, shops(timezone)")
      .eq("user_id", userId)
      .eq("status", "approved");
    if (shopId) query = query.eq("shop_id", shopId);
    return query.maybeSingle();
  }, "Shop access could not be verified. Try again.");
  if (error) throw new Error("Shop access could not be verified. Try again.");
  const member = data as {
    shop_id?: string;
    role?: string;
    status?: string;
    shops?: { timezone?: string } | null;
  } | null;
  if (
    !member?.shop_id ||
    member.status !== "approved" ||
    !APP_ROLES.includes(member.role as AppRole) ||
    (shopId && member.shop_id !== shopId)
  ) {
    throw new Error("You do not have access to this shop.");
  }
  const { data: rows, error: permissionError } = await accessQuery(
    () =>
      sb
        .from("role_permissions")
        .select("role, permission, allowed")
        .eq("shop_id", member.shop_id!),
    "Shop permissions could not be verified. Try again.",
  );
  if (permissionError) throw new Error("Shop permissions could not be verified. Try again.");
  const overrides = (rows ?? []) as PermissionOverride[];
  const role = member.role as AppRole;
  return {
    shopId: member.shop_id,
    role,
    timezone: member.shops?.timezone ?? "America/Chicago",
    overrides,
    permissions: resolvePermissions(role, overrides),
  };
}

export function assertShopPermission(access: ShopAccess, permission: PermissionKey): void {
  if (
    access.permissions[permission] !== true ||
    (access.role === "display" &&
      (permission === "view_customer_details" || permission === "use_assistant"))
  ) {
    throw new Error("You do not have permission to perform this action.");
  }
}

export async function requireShopPermission(
  supabase: unknown,
  userId: string,
  permission: PermissionKey,
  shopId?: string,
): Promise<ShopAccess> {
  const access = await requireShopAccess(supabase, userId, shopId);
  assertShopPermission(access, permission);
  return access;
}
