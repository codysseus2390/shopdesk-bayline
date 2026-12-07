export interface HankAccessRpcClient {
  rpc: (
    name: "can_access_hank",
    args: { _shop_id: string },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

/** Verify the database privacy migration before Hank reads or persists context. */
export async function requireHankPrivacyReady(supabase: HankAccessRpcClient, shopId: string) {
  const message = "Hank's private-data protections are not ready. Ask an admin to finish setup.";
  let result: { data: unknown; error: unknown };
  try {
    result = await supabase.rpc("can_access_hank", { _shop_id: shopId });
  } catch {
    throw new Error(message);
  }
  if (result.error || result.data !== true) throw new Error(message);
}
