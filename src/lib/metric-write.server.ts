import {
  metricWriteReviewSchema,
  metricWriteResultSchema,
  type MetricWriteAction,
} from "./metric-write";

export interface MetricWriteRpc {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { message: string } | null;
  }>;
}
export async function prepareMetricActions(
  client: unknown,
  shopId: string,
  actions: MetricWriteAction[],
  requestId: string,
) {
  if (!actions.length)
    throw new Error("Enter a value or choose an explicit clear before reviewing.");
  const { data, error } = await (client as MetricWriteRpc).rpc("prepare_metric_write", {
    p_shop_id: shopId,
    p_actions: actions,
    p_request_id: requestId,
  });
  if (error) throw new Error(error.message);
  const parsed = metricWriteReviewSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("The saved review could not be verified. Nothing was saved.");
  return parsed.data;
}
export async function commitPreparedMetricWrite(client: unknown, previewId: string) {
  const { data, error } = await (client as MetricWriteRpc).rpc("commit_metric_write", {
    p_preview_id: previewId,
  });
  if (error) throw new Error(error.message);
  const parsed = metricWriteResultSchema.safeParse(data);
  if (!parsed.success)
    throw new Error(
      "The save response could not be verified. Retry the same review to check its result.",
    );
  return parsed.data;
}
export async function requireMetricWriteShop(supabase: unknown, userId: string) {
  const { requireShopPermission } = await import("./access.server");
  return requireShopPermission(supabase, userId, "edit_dashboard_numbers");
}

/** A current explicit productivity denial also protects the review's before/after values. */
export async function requireMetricProductivityAccess(client: unknown, shopId: string) {
  const { data, error } = await (client as MetricWriteRpc).rpc("can_view_dashboard_productivity", {
    p_shop_id: shopId,
  });
  if (error || data !== true)
    throw new Error("You do not have permission to view or review staff productivity.");
}
