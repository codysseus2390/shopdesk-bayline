import { z } from "zod";
import type { DetectedProposal, ShopAiToolContext } from "./tools.server";
import { findShopAiTool } from "./tools.server";
import {
  confirmDetectedProposal,
  type GenericConfirmationResult,
} from "./detected-confirmation.server";

const confirmationResult = z.object({
  ok: z.boolean(),
  dataChanged: z.boolean(),
  reply: z.string(),
  saved: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
const claimResult = z.object({
  claimed: z.boolean(),
  state: z.string(),
  actionId: z.string().uuid(),
  result: confirmationResult.nullable(),
});
interface TrustedCardStore {
  finish: (
    actionId: string,
    state: "completed" | "uncertain",
    result: GenericConfirmationResult,
  ) => Promise<void>;
  record: (entry: Record<string, unknown>) => Promise<void>;
  reply: (result: GenericConfirmationResult) => Promise<void>;
}

/** Authenticate/read with the caller; claim atomically in SQL; keep privileged writes scoped. */
export async function confirmStoredDetectedProposal(
  ctx: ShopAiToolContext,
  proposalId: string,
  disabled: string[],
  store: TrustedCardStore,
): Promise<GenericConfirmationResult> {
  const { data: pending, error } = await ctx.supabase
    .from("ai_actions")
    .select("id, proposal, metric_actions")
    .eq("shop_id", ctx.shopId)
    .eq("tool", "propose_detected_changes")
    .eq("trusted_server_write", true)
    .contains("proposal", { id: proposalId })
    .maybeSingle();
  if (error || !pending?.proposal || pending.metric_actions !== null)
    throw new Error("That card needs a new preview before saving.");
  const proposal = pending.proposal as DetectedProposal;
  if (proposal.id !== proposalId) throw new Error("The confirmation card could not be verified.");
  let claimed = false;
  const result = await confirmDetectedProposal(ctx, proposal, disabled, findShopAiTool, {
    record: store.record,
    finish: (state, value) => store.finish(pending.id as string, state, value),
    claim: async () => {
      const { data, error: claimError } = await ctx.supabase.rpc("claim_hank_action_proposal", {
        p_proposal_id: proposalId,
      });
      if (claimError)
        throw new Error(
          "This card could not be approved. Refresh for a new preview before saving.",
        );
      const claim = claimResult.parse(data);
      if (claim.actionId !== pending.id)
        throw new Error("The confirmation card could not be verified.");
      claimed = claim.claimed;
      return {
        claimed,
        result: claim.state === "completed" || claim.state === "uncertain" ? claim.result : null,
      };
    },
  });
  // Only the winning claim creates a shared receipt. A repeated click is read-only.
  if (claimed) {
    try {
      await store.reply(result);
    } catch {
      return {
        ...result,
        ok: false,
        reply: `${result.reply}\nThe conversation receipt could not be saved. Refresh and check the relevant records before continuing.`,
      };
    }
  }
  return result;
}
