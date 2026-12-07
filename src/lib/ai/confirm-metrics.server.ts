import { z } from "zod";
import type { ShopAiToolContext } from "./tools.server";

const confirmationResult = z.object({
  ok: z.boolean(),
  dataChanged: z.boolean(),
  reply: z.string(),
  saved: z.number().int().nonnegative(),
  total: z.number().int().min(1).max(25),
  alreadySaved: z.boolean().optional(),
  conflict: z.boolean().optional(),
});

/** Only the database's trusted, current displayed card supplies executable values. */
export async function confirmMetricProposal(
  ctx: ShopAiToolContext,
  proposalId: string,
  _disabledTools: string[],
) {
  if (!ctx.can("use_assistant") || !ctx.can("edit_dashboard_numbers"))
    throw new Error("You do not have permission to save shop numbers.");
  const { data, error } = await ctx.supabase.rpc("confirm_hank_metric_proposal", {
    p_proposal_id: proposalId,
  });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883")
      throw new Error("Hank's integrity update is not ready. Ask an admin to finish setup.");
    throw new Error(
      `The save result could not be verified: ${error.message}. Retry this same card; completed records will be skipped.`,
    );
  }
  const result = confirmationResult.safeParse(data);
  if (!result.success)
    throw new Error(
      "The save result could not be verified. Retry this same card; completed records will be skipped.",
    );
  return result.data;
}
