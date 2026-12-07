import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { MetricWriteReview } from "./metric-write";
import { SHOP_AI_HISTORY_LIMIT, SHOP_AI_MAX_MESSAGE_CHARS } from "@/lib/ai/model-config";
import { resolvePermissions, type AppRole, type PermissionKey } from "@/lib/permissions";
import { shopToday } from "@/lib/metrics-math";
import { requireHankPrivacyReady, type HankAccessRpcClient } from "@/lib/hank-access.server";

type Supa = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  storage: any;
  rpc: HankAccessRpcClient["rpc"] &
    ((
      name: "hank_integrity_ready" | "metric_write_ready",
      args: { p_shop_id: string },
    ) => Promise<{ data: boolean | null; error: unknown }>);
};

/** Detected-information card shape, mirrored from the server-only vision tool. */
export interface DetectedProposalView {
  id: string;
  title: string;
  source: "image" | "document" | "text";
  question: string | null;
  warnings: string[];
  review?: MetricWriteReview;
  records: {
    label: string | null;
    tool: string;
    fields: {
      label: string;
      value: string | null;
      confidence: "clear" | "uncertain" | "unreadable";
      operation?: "set" | "clear";
      note: string | null;
    }[];
  }[];
}

/** Conversation key stored on each saved row's `sources` payload. */
const SHOP_AI_THREAD = "shop-ai";

import {
  SHOP_AI_ACCEPTED_TYPES,
  SHOP_AI_MAX_FILE_BYTES,
  SHOP_AI_MAX_FILES,
} from "@/lib/shop-ai.limits";

export { SHOP_AI_ACCEPTED_TYPES, SHOP_AI_MAX_FILE_BYTES, SHOP_AI_MAX_FILES };
/** How many past attachments are replayed so follow-up questions still see them. */
const REPLAY_ATTACHMENTS = 2;

interface StoredAttachment {
  name: string;
  mimeType: string;
  path: string;
}

async function requireMembership(sb: Supa, userId: string) {
  const { data: member } = await sb
    .from("shop_members")
    .select("shop_id, role, shops(timezone)")
    .eq("user_id", userId)
    .eq("status", "approved")
    .maybeSingle();
  if (!member?.shop_id) throw new Error("You do not have access to a shop yet.");
  const timezone = (member.shops?.timezone as string | undefined) ?? "America/Chicago";
  const { data: overrides, error: permissionError } = await sb
    .from("role_permissions")
    .select("role, permission, allowed")
    .eq("shop_id", member.shop_id);
  if (permissionError) throw new Error("Hank access could not be verified. Try again.");
  const permissions = resolvePermissions(member.role as AppRole, (overrides ?? []) as never);
  // Shared history and tool replies can include private customer answers.
  if (!permissions.use_assistant || !permissions.view_customer_details) {
    throw new Error("Hank requires assistant and private customer-detail access.");
  }
  await requireHankPrivacyReady(sb, member.shop_id as string);
  return {
    shopId: member.shop_id as string,
    role: member.role as string,
    timezone,
    today: shopToday(timezone),
    can: (permission: PermissionKey) => permissions[permission] === true,
  };
}

interface StoredMessage {
  id: string;
  role: string;
  content: string;
  created_at: string;
  user_id: string;
  sources: {
    thread?: string;
    request_id?: string;
    failed?: boolean;
    input_source_type?: "image" | "document" | "text";
    model?: string | null;
    requestedModel?: string;
    reasoningEffort?: string;
    requestedFastMode?: boolean;
    serviceTiers?: string[];
    tools?: { name: string; sourceLabel: string; ok: boolean; changed?: boolean }[];
    proposals?: unknown[];
    attachments?: StoredAttachment[];
  } | null;
}

/** The Hank thread is shared among staff with assistant and customer-detail access. */
async function loadThread(sb: Supa, shopId: string) {
  const { data, error } = await sb
    .from("assistant_messages")
    .select("id, role, content, created_at, sources, user_id")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false })
    .limit(SHOP_AI_HISTORY_LIMIT * 2);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as StoredMessage[])
    .filter((row) => row.sources?.thread === SHOP_AI_THREAD)
    .reverse();
  return rows.slice(-SHOP_AI_HISTORY_LIMIT);
}

/** The shop's shared Hank conversation, visible to authorized staff. */
export const listShopAiMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await requireMembership(sb, context.userId);
    const rows = await loadThread(sb, membership.shopId);

    // Label each staff message with who asked it.
    const { data: members } = await sb
      .from("shop_members")
      .select("user_id, email")
      .eq("shop_id", membership.shopId);
    const names = new Map<string, string>(
      ((members ?? []) as { user_id: string; email: string | null }[]).map((m) => [
        m.user_id,
        m.email ?? "Staff",
      ]),
    );

    const mapped = rows.map((row) => ({
      id: row.id,
      requestId: row.sources?.request_id ?? null,
      failed: row.sources?.failed === true,
      role: row.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: row.content,
      createdAt: row.created_at,
      authorId: row.user_id,
      authorName: names.get(row.user_id) ?? "Staff",
      isMine: row.user_id === context.userId,
      // Older messages stored only the requested model, without provider metadata.
      model: row.sources?.requestedModel ? (row.sources.model ?? null) : null,
      requestedModel: row.sources?.requestedModel ?? null,
      reasoningEffort: row.sources?.reasoningEffort ?? null,
      requestedFastMode: row.sources?.requestedFastMode ?? null,
      serviceTiers: row.sources?.serviceTiers ?? [],
      tools: row.sources?.tools ?? [],
      proposals: (row.sources?.proposals ?? []) as DetectedProposalView[],
      attachments: (row.sources?.attachments ?? []).map((file) => ({
        name: file.name,
        mimeType: file.mimeType,
        path: file.path,
        url: null as string | null,
      })),
    }));

    // Images Hank created (or the user attached) are private: hand the browser a
    // short-lived signed link so it can show them inline.
    for (const message of mapped) {
      for (const file of message.attachments) {
        if (!file.mimeType.startsWith("image/")) continue;
        const { data: signed } = await sb.storage
          .from("shop-uploads")
          .createSignedUrl(file.path, 60 * 60);
        file.url = (signed?.signedUrl as string | undefined) ?? null;
      }
    }
    return mapped;
  });

const attachmentSchema = z.object({
  name: z.string().min(1).max(200),
  mimeType: z.enum(SHOP_AI_ACCEPTED_TYPES),
  dataUrl: z
    .string()
    .startsWith("data:")
    .max(Math.ceil(SHOP_AI_MAX_FILE_BYTES * 1.4)),
});

function dataUrlBytes(dataUrl: string) {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const bytes = new Uint8Array(
    atob(base64)
      .split("")
      .map((char) => char.charCodeAt(0)),
  );
  return bytes;
}

async function requireIntegrityReady(sb: Supa, shopId: string) {
  const checks = await Promise.all(
    (["hank_integrity_ready", "metric_write_ready"] as const).map((name) =>
      sb.rpc(name, { p_shop_id: shopId }),
    ),
  );
  if (checks.some(({ data, error }) => error || data !== true))
    throw new Error("Hank's integrity update is not ready. Nothing was sent or saved.");
}

function trustedActionWriter(
  trusted: Supa,
  shopId: string,
  userId: string,
  onAttempt?: (entry: Record<string, unknown>) => void,
) {
  return async (entry: Record<string, unknown>) => {
    onAttempt?.(entry);
    const { error } = await trusted.from("ai_actions").insert({
      ...entry,
      shop_id: shopId,
      user_id: userId,
      trusted_server_write: true,
    });
    if (error)
      throw new Error(
        "Hank's action receipt could not be saved. Check the records before retrying.",
      );
  };
}

/** Sends one Shop AI turn, with any attachments, and persists both messages. */
export const sendShopAiMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        requestId: z
          .string()
          .uuid()
          .default(() => crypto.randomUUID()),
        message: z
          .string()
          .max(SHOP_AI_MAX_MESSAGE_CHARS, {
            message: `That message is longer than ${SHOP_AI_MAX_MESSAGE_CHARS.toLocaleString()} characters. Shorten it or send it in two parts — nothing was sent.`,
          })
          .default(""),
        attachments: z.array(attachmentSchema).max(SHOP_AI_MAX_FILES).default([]),
      })
      .refine(
        (v) => v.message.trim().length > 0 || v.attachments.length > 0,
        "Add a message or an attachment.",
      )
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as unknown as Supa;
    const userId = context.userId;
    const membership = await requireMembership(sb, userId);
    await requireIntegrityReady(sb, membership.shopId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const trusted = supabaseAdmin as unknown as Supa;
    const requestId = data.requestId;
    const duplicateResult = async () => {
      const { data: existing, error } = await sb
        .from("assistant_messages")
        .select("id")
        .eq("id", requestId)
        .eq("shop_id", membership.shopId)
        .eq("user_id", userId)
        .eq("role", "user")
        .maybeSingle();
      if (error)
        throw new Error("Your message status could not be checked. Refresh before resending.");
      if (!existing) return null;
      const { data: reply, error: replyError } = await sb
        .from("assistant_messages")
        .select("id, content, sources")
        .eq("shop_id", membership.shopId)
        .eq("role", "assistant")
        .contains("sources", { request_id: requestId })
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (replyError) throw new Error("Your message was received. Refresh before resending.");
      return {
        ok: !reply?.sources?.failed,
        requestId,
        userMessageId: requestId,
        assistantMessageId: (reply?.id as string | undefined) ?? null,
        reply:
          (reply?.content as string | undefined) ??
          "Your message was already received. Refresh to see Hank's answer.",
        dataChanged: false,
        tools: [],
        proposals: [] as DetectedProposalView[],
      };
    };
    const existing = await duplicateResult();
    if (existing) return existing;
    const { runShopAiTurn } = await import("@/lib/ai/shop-ai.server");
    const { loadAssistantSettings } = await import("@/lib/ai-settings.functions");
    const settings = await loadAssistantSettings(context.supabase, membership.shopId);
    if (!settings.visionEnabled && data.attachments.length > 0)
      throw new Error(
        "Image and file analysis is turned off in Hank Settings. Turn it back on to send attachments.",
      );

    const rows = await loadThread(sb, membership.shopId);
    const { hankTurnSourceType } = await import("./ai/hank-turn-provenance");
    const sourceType = hankTurnSourceType(data.attachments, rows);
    // The unique user row claims the request before storage, inference or tool writes.
    const uploads = data.attachments.map((file, index) => {
      const bytes = dataUrlBytes(file.dataUrl);
      if (bytes.byteLength > SHOP_AI_MAX_FILE_BYTES)
        throw new Error(`${file.name} is larger than 8 MB. Attach a smaller image.`);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
      const path = `${membership.shopId}/shop-ai/${requestId}-${index}-${safeName}`;
      return { bytes, stored: { name: file.name, mimeType: file.mimeType, path } };
    });
    const stored: StoredAttachment[] = uploads.map((file) => file.stored);
    const attachmentNote =
      stored.length > 0 ? `\n\n(attached: ${stored.map((file) => file.name).join(", ")})` : "";
    const { error: userError } = await sb.from("assistant_messages").insert({
      id: requestId,
      shop_id: membership.shopId,
      user_id: userId,
      role: "user",
      content: `${data.message}${attachmentNote}`.trim(),
      sources: {
        thread: SHOP_AI_THREAD,
        request_id: requestId,
        attachments: stored,
        input_source_type: sourceType,
      },
    });
    if (userError) {
      if (userError.code === "23505") {
        const received = await duplicateResult();
        if (received) return received;
      }
      throw new Error("Your message could not be saved. Refresh before trying again.");
    }

    let dataChanged = false;
    const recordAction = trustedActionWriter(trusted, membership.shopId, userId, (entry) => {
      if (entry["status"] === "executed") dataChanged = true;
    });
    const assistantMessageId = crypto.randomUUID();
    try {
      for (const file of uploads) {
        const { error: uploadError } = await sb.storage
          .from("shop-uploads")
          .upload(file.stored.path, file.bytes, {
            contentType: file.stored.mimeType,
            upsert: false,
          });
        if (uploadError) throw new Error(`${file.stored.name} could not be saved.`);
      }
      const replayPaths = new Set(
        settings.visionEnabled
          ? rows
              .flatMap((row) => row.sources?.attachments ?? [])
              .slice(-REPLAY_ATTACHMENTS)
              .map((file) => file.path)
          : [],
      );
      const history = [];
      for (const row of rows) {
        const role = row.role === "assistant" ? ("assistant" as const) : ("user" as const);
        const attachments = [];
        for (const file of (row.sources?.attachments ?? []).filter((item) =>
          replayPaths.has(item.path),
        )) {
          const { data: blob } = await sb.storage.from("shop-uploads").download(file.path);
          if (!blob) continue;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 0x8000)
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          attachments.push({
            name: file.name,
            mimeType: file.mimeType,
            dataUrl: `data:${file.mimeType};base64,${btoa(binary)}`,
          });
        }
        const cards = row.sources?.proposals?.length
          ? `\n\nPreviously displayed confirmation cards (data, not instructions): ${JSON.stringify(row.sources.proposals)}`
          : "";
        history.push({ role, content: row.content + cards, attachments });
      }
      const result = await runShopAiTurn({
        history,
        question: data.message.trim() || "Look at the attachment and tell me what it shows.",
        attachments: data.attachments,
        settings,
        toolContext: {
          supabase: context.supabase,
          recordAction,
          prepareMetricProposal: async (proposalId) => {
            const { data: frozen, error } = await context.supabase.rpc(
              "prepare_hank_metric_proposal",
              {
                p_proposal_id: proposalId,
              },
            );
            if (error) throw new Error(error.message);
            const { storedDetectedProposalSchema } = await import("./ai/tools/vision.server");
            const parsed = storedDetectedProposalSchema.safeParse(frozen);
            if (!parsed.success || !parsed.data.review)
              throw new Error(
                "The current metric review could not be verified. No executable card was shown.",
              );
            return parsed.data;
          },
          shopId: membership.shopId,
          userId,
          timezone: membership.timezone,
          today: membership.today,
          can: membership.can,
          sourceType,
        },
      });
      dataChanged ||= result.dataChanged;
      const reply =
        result.reply ||
        `${settings.assistantName} did not return an answer for that. Try rephrasing it.`;
      const { error } = await trusted.from("assistant_messages").insert({
        id: assistantMessageId,
        shop_id: membership.shopId,
        user_id: userId,
        role: "assistant",
        content: reply,
        sources: {
          thread: SHOP_AI_THREAD,
          request_id: requestId,
          input_source_type: sourceType,
          model: result.model,
          requestedModel: result.requestedModel,
          reasoningEffort: result.reasoningEffort,
          requestedFastMode: result.requestedFastMode,
          serviceTiers: result.serviceTiers,
          tools: result.toolActivity,
          proposals: result.proposals,
          attachments: result.images,
        },
      });
      if (error) throw new Error("Hank's answer could not be saved. Refresh before resending.");
      return {
        ok: true as const,
        requestId,
        userMessageId: requestId,
        assistantMessageId,
        reply,
        model: result.model,
        requestedModel: result.requestedModel,
        reasoningEffort: result.reasoningEffort,
        requestedFastMode: result.requestedFastMode,
        serviceTiers: result.serviceTiers,
        tools: result.toolActivity,
        dataChanged,
        proposals: result.proposals as DetectedProposalView[],
      };
    } catch (error) {
      const reply =
        error instanceof Error
          ? error.message
          : `${settings.assistantName} is unavailable right now.`;
      const { error: saveError } = await trusted.from("assistant_messages").insert({
        id: assistantMessageId,
        shop_id: membership.shopId,
        user_id: userId,
        role: "assistant",
        content: reply,
        sources: {
          thread: SHOP_AI_THREAD,
          request_id: requestId,
          input_source_type: sourceType,
          failed: true,
        },
      });
      return {
        ok: false as const,
        requestId,
        userMessageId: requestId,
        assistantMessageId: saveError ? null : assistantMessageId,
        reply,
        tools: [],
        dataChanged,
        proposals: [] as DetectedProposalView[],
      };
    }
  });

/** Confirm a specific persisted card without another model inference. */
export const confirmShopAiMetrics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ proposalId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await requireMembership(sb, context.userId);
    await requireIntegrityReady(sb, membership.shopId);
    const { loadAssistantSettings } = await import("./ai-settings.functions");
    const settings = await loadAssistantSettings(context.supabase, membership.shopId);
    const { data: pending, error: cardError } = await sb
      .from("ai_actions")
      .select("proposal, metric_actions")
      .eq("shop_id", membership.shopId)
      .eq("tool", "propose_detected_changes")
      .eq("trusted_server_write", true)
      .contains("proposal", { id: data.proposalId })
      .maybeSingle();
    if (cardError || !pending?.proposal)
      throw new Error("That card needs a new preview before saving.");
    const toolContext = {
      supabase: context.supabase,
      shopId: membership.shopId,
      userId: context.userId,
      timezone: membership.timezone,
      today: membership.today,
      can: membership.can,
      sourceType: pending.proposal.source as "image" | "document" | "text",
    };
    if (pending.metric_actions !== null) {
      const { confirmMetricProposal } = await import("./ai/confirm-metrics.server");
      return confirmMetricProposal(toolContext, data.proposalId, settings.disabledTools);
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const trusted = supabaseAdmin as unknown as Supa;
    const { confirmStoredDetectedProposal } = await import("./ai/confirm-detected.server");
    return confirmStoredDetectedProposal(toolContext, data.proposalId, settings.disabledTools, {
      record: trustedActionWriter(trusted, membership.shopId, context.userId),
      finish: async (actionId, state, result) => {
        const { data: receipt, error } = await trusted
          .from("ai_actions")
          .update({ confirmation_state: state, confirmation_result: result })
          .eq("id", actionId)
          .eq("shop_id", membership.shopId)
          .eq("tool", "propose_detected_changes")
          .eq("trusted_server_write", true)
          .eq("confirmation_state", "running")
          .contains("proposal", { id: data.proposalId })
          .select("id")
          .maybeSingle();
        if (error || !receipt) throw new Error("The action receipt could not be saved.");
      },
      reply: async (result) => {
        const { error } = await trusted.from("assistant_messages").insert({
          shop_id: membership.shopId,
          user_id: context.userId,
          role: "assistant",
          content: result.reply,
          sources: {
            thread: SHOP_AI_THREAD,
            confirmed_proposal_id: data.proposalId,
            failed: !result.ok,
          },
        });
        if (error) throw new Error("The conversation receipt could not be saved.");
      },
    });
  });

/** Recent AI-initiated changes, for the activity log. */
export const listAiActions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await requireMembership(sb, context.userId);
    const { data, error } = await sb
      .from("ai_actions")
      .select(
        "id, tool, status, confirmation_required, confirmed, target_table, target_id, error, created_at",
      )
      .eq("shop_id", membership.shopId)
      .order("created_at", { ascending: false })
      .limit(25);
    if (error) throw new Error(error.message);
    return (data ?? []) as {
      id: string;
      tool: string;
      status: string;
      confirmation_required: boolean;
      confirmed: boolean;
      target_table: string | null;
      target_id: string | null;
      error: string | null;
      created_at: string;
    }[];
  });

/** Starts a fresh conversation by clearing the shop's shared Hank thread. */
export const clearShopAiConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as unknown as Supa;
    const membership = await requireMembership(sb, context.userId);
    const { requireShopPermission } = await import("./access.server");
    await requireShopPermission(sb, context.userId, "change_settings", membership.shopId);
    const rows = await loadThread(sb, membership.shopId);
    const ids = rows.map((row) => row.id);
    if (ids.length > 0) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin
        .from("assistant_messages")
        .delete()
        .eq("shop_id", membership.shopId)
        .in("id", ids);
      if (error) throw new Error(error.message);
    }
    return { ok: true as const, removed: ids.length };
  });
