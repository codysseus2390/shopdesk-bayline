/**
 * Hank Settings: identity, personality (developer instructions), behaviour
 * toggles, model/thinking/Fast configuration and which action tools are allowed.
 *
 * Personality text is stored in the database as developer/system instruction
 * text and has its own, much larger, limit than ordinary chat messages.
 * API keys are never stored or returned here — they stay in server secrets.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { requireShopAccess, requireShopPermission } from "@/lib/access.server";
import {
  SHOP_AI_MAX_PERSONALITY_CHARS,
  decodeShopAiConfig,
  encodeShopAiConfig,
  shopAiConfigSchema,
} from "@/lib/ai/model-config";
import { ASSISTANT_SETTINGS_DEFAULTS, type AssistantSettings } from "@/lib/ai/persona";

type Supa = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

async function membership(
  supabase: unknown,
  userId: string,
  permission?: Parameters<typeof requireShopPermission>[2],
) {
  const access = permission
    ? await requireShopPermission(supabase, userId, permission)
    : await requireShopAccess(supabase, userId);
  return { shop_id: access.shopId, role: access.role, overrides: access.overrides };
}

function fromRow(row: Record<string, unknown> | null | undefined): AssistantSettings {
  if (!row) return ASSISTANT_SETTINGS_DEFAULTS;
  return {
    assistantName: (row["assistant_name"] as string) || ASSISTANT_SETTINGS_DEFAULTS.assistantName,
    subtitle: (row["subtitle"] as string) || ASSISTANT_SETTINGS_DEFAULTS.subtitle,
    avatarUrl: (row["avatar_url"] as string | null) ?? null,
    personality: (row["personality"] as string) ?? "",
    casualLanguage: Boolean(row["casual_language"]),
    humor: Boolean(row["humor"]),
    mildProfanity: Boolean(row["mild_profanity"]),
    shopBanter: Boolean(row["shop_banter"]),
    customerFacingProfessional: Boolean(row["customer_facing_professional"]),
    ...decodeShopAiConfig(row["model_tier"]),
    disabledTools: (row["disabled_tools"] as string[]) ?? [],
    visionEnabled: Boolean(row["vision_enabled"]),
    updatedAt: (row["updated_at"] as string | null) ?? null,
  };
}

async function loadSettingsRow(sb: Supa, shopId: string) {
  const { data, error } = await sb
    .from("ai_settings")
    .select("*")
    .eq("shop_id", shopId)
    .maybeSingle();
  if (error) throw new Error("Hank's settings could not be loaded. Try again.");
  return data as Record<string, unknown> | null;
}

/** Server-side read used by the assistant itself. Read failures never become defaults. */
export async function loadAssistantSettings(
  supabase: unknown,
  shopId: string,
): Promise<AssistantSettings> {
  return fromRow(await loadSettingsRow(supabase as Supa, shopId));
}

/** Any approved staff member may read the identity/behaviour configuration. */
export const getAiSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as unknown as Supa;
    const member = await membership(sb, context.userId);
    const row = await loadSettingsRow(sb, member.shop_id);
    const settings = fromRow(row);
    const vr = row ?? {};
    const { HANK_TTS_MODEL, HANK_VOICE_DEFAULTS } = await import("@/lib/ai/voice-config");
    const voice = {
      enabled: Boolean(vr["voice_enabled"]),
      autoSpeak: Boolean(vr["voice_auto_speak"]),
      voiceId: (vr["voice_id"] as string | null) ?? null,
      voiceName: (vr["voice_name"] as string | null) ?? null,
      speed: Number(vr["voice_speed"] ?? HANK_VOICE_DEFAULTS.speed),
      stability: Number(vr["voice_stability"] ?? HANK_VOICE_DEFAULTS.stability),
      similarity: Number(vr["voice_similarity"] ?? HANK_VOICE_DEFAULTS.similarity),
      style: Number(vr["voice_style"] ?? HANK_VOICE_DEFAULTS.style),
      speakerBoost: vr["voice_speaker_boost"] !== false,
      inputMode: (vr["voice_input_mode"] === "push"
        ? "push"
        : vr["voice_input_mode"] === "wake"
          ? "wake"
          : "auto") as "auto" | "push" | "wake",
      autoListen: vr["voice_auto_listen"] !== false,
      wakeEnabled: Boolean(vr["voice_wake_enabled"]),
      wakePhrase: (
        (vr["voice_wake_phrase"] as string | null) ?? HANK_VOICE_DEFAULTS.wakePhrase
      ).trim(),
      wakeSound: vr["voice_wake_sound"] !== false,
      wakeResponse: Boolean(vr["voice_wake_response"]),
      wakeTimeoutSeconds: Number(
        vr["voice_wake_timeout_seconds"] ?? HANK_VOICE_DEFAULTS.wakeTimeoutSeconds,
      ),
    };
    const { shopAiToolCatalogue } = await import("@/lib/ai/tools.server");
    const { SHOP_AI_ACCEPTED_TYPES, SHOP_AI_MAX_FILE_BYTES, SHOP_AI_MAX_FILES } =
      await import("@/lib/shop-ai.limits");
    return {
      role: member.role,
      settings,
      tools: shopAiToolCatalogue(),
      attachments: {
        types: [...SHOP_AI_ACCEPTED_TYPES],
        maxFileBytes: SHOP_AI_MAX_FILE_BYTES,
        maxFiles: SHOP_AI_MAX_FILES,
      },
      voice,
      voiceModel: HANK_TTS_MODEL,
      /** True when the secrets are present. The values themselves are never returned. */
      apiKeyConfigured:
        process.env["VERCEL_ENV"] === "preview"
          ? process.env["SHOPDESK_PREVIEW_AI_ENABLED"] === "true" &&
            Boolean(process.env["SHOPDESK_PREVIEW_OPENAI_API_KEY"]) &&
            member.shop_id === process.env["SHOPDESK_PREVIEW_SHOP_ID"] &&
            Boolean(process.env["SHOPDESK_PREVIEW_USER_IDS"]?.split(",").includes(context.userId))
          : Boolean(process.env["OPENAI_API_KEY"]),
      voiceConfigured: Boolean(process.env["ELEVENLABS_API_KEY"]),
    };
  });

/** Honor current role overrides for the shop's settings permission. */
export const saveAiSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        assistantName: z.string().trim().min(1).max(40),
        subtitle: z.string().trim().max(80).default(""),
        avatarUrl: z.string().trim().max(500).nullable().default(null),
        personality: z.string().max(SHOP_AI_MAX_PERSONALITY_CHARS).default(""),
        casualLanguage: z.boolean(),
        humor: z.boolean(),
        mildProfanity: z.boolean(),
        shopBanter: z.boolean(),
        customerFacingProfessional: z.boolean(),
        model: z.string().optional(),
        reasoningEffort: z.string().optional(),
        fastMode: z.boolean().optional(),
        // Older open clients can still save identity/behaviour without resetting model choices.
        modelTier: z.enum(["fast", "standard", "deep"]).optional(),
        disabledTools: z.array(z.string().max(80)).max(80).default([]),
        visionEnabled: z.boolean(),
      })
      .superRefine((settings, ctx) => {
        const hasModelConfig =
          settings.model !== undefined ||
          settings.reasoningEffort !== undefined ||
          settings.fastMode !== undefined;
        if (hasModelConfig) {
          const result = shopAiConfigSchema.safeParse({
            model: settings.model,
            reasoningEffort: settings.reasoningEffort,
            fastMode: settings.fastMode,
          });
          if (!result.success) result.error.issues.forEach((issue) => ctx.addIssue(issue));
        } else if (settings.modelTier === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["model"],
            message: "Choose a model, thinking level and Fast mode before saving.",
          });
        }
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sb = context.supabase as unknown as Supa;
    const member = await membership(sb, context.userId, "change_settings");
    const modelTier =
      data.model === undefined
        ? undefined
        : encodeShopAiConfig(
            shopAiConfigSchema.parse({
              model: data.model,
              reasoningEffort: data.reasoningEffort,
              fastMode: data.fastMode,
            }),
          );

    const { error } = await sb.from("ai_settings").upsert(
      {
        shop_id: member.shop_id,
        assistant_name: data.assistantName,
        subtitle: data.subtitle,
        avatar_url: data.avatarUrl,
        personality: data.personality,
        casual_language: data.casualLanguage,
        humor: data.humor,
        mild_profanity: data.mildProfanity,
        shop_banter: data.shopBanter,
        customer_facing_professional: data.customerFacingProfessional,
        // Omitting this on legacy saves preserves the current choice atomically.
        ...(modelTier === undefined ? {} : { model_tier: modelTier }),
        disabled_tools: data.disabledTools,
        vision_enabled: data.visionEnabled,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "shop_id" },
    );
    if (error) throw new Error(error.message);

    await sb.rpc("log_audit_event", {
      p_action: "ai_settings_saved",
      p_target: "ai_settings",
      p_detail: {
        personality_chars: data.personality.length,
        ...(modelTier === undefined
          ? { model_settings_preserved: true }
          : { model_tier: modelTier }),
        disabled_tools: data.disabledTools.length,
      },
    });
    return { ok: true as const };
  });
