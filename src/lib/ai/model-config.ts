/** Central Hank model settings and limits. */
import { z } from "zod";

export const SHOP_AI_MODEL_IDS = [
  "gpt-6.1-sol",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-6-astra",
  "gpt-5.6-luna",
] as const;
export const SHOP_AI_REASONING_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;
export type ShopAiModelId = (typeof SHOP_AI_MODEL_IDS)[number];
export type ShopAiReasoningEffort = (typeof SHOP_AI_REASONING_EFFORTS)[number];

/** Official short-context, global Standard prices per million tokens; Fast is 2x. */
export const SHOP_AI_MODEL_OPTIONS: {
  id: ShopAiModelId;
  label: string;
  inputPrice: number;
  outputPrice: number;
  efforts: readonly ShopAiReasoningEffort[];
}[] = [
  {
    id: "gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    inputPrice: 2,
    outputPrice: 10,
    efforts: SHOP_AI_REASONING_EFFORTS.slice(1),
  },
  {
    id: "gpt-6-sol",
    label: "GPT-6 Sol",
    inputPrice: 2,
    outputPrice: 10,
    efforts: SHOP_AI_REASONING_EFFORTS,
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    inputPrice: 0.1,
    outputPrice: 0.5,
    efforts: SHOP_AI_REASONING_EFFORTS,
  },
  {
    id: "gpt-6-astra",
    label: "GPT-6 Astra",
    inputPrice: 10,
    outputPrice: 50,
    efforts: SHOP_AI_REASONING_EFFORTS.slice(1),
  },
  {
    id: "gpt-5.6-luna",
    label: "GPT-5.6 Luna",
    inputPrice: 0.2,
    outputPrice: 1.2,
    efforts: SHOP_AI_REASONING_EFFORTS,
  },
];

export const shopAiConfigSchema = z
  .object({
    model: z.enum(SHOP_AI_MODEL_IDS),
    reasoningEffort: z.enum(SHOP_AI_REASONING_EFFORTS),
    fastMode: z.boolean(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const option = SHOP_AI_MODEL_OPTIONS.find((item) => item.id === config.model)!;
    if (!option.efforts.includes(config.reasoningEffort)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reasoningEffort"],
        message: `${option.label} does not support ${config.reasoningEffort} thinking. Choose a supported level.`,
      });
    }
  });
export type ShopAiConfig = z.infer<typeof shopAiConfigSchema>;

export const SHOP_AI_DEFAULT_CONFIG: ShopAiConfig = {
  model: "gpt-6.1-sol",
  reasoningEffort: "medium",
  fastMode: false,
};

/** Reuse the existing unconstrained TEXT column; no database or credential changes. */
export function encodeShopAiConfig(config: ShopAiConfig): string {
  return `hank-v1:${JSON.stringify(shopAiConfigSchema.parse(config))}`;
}

export function decodeShopAiConfig(saved: unknown): ShopAiConfig {
  // All old tiers pointed to the same placeholder. Upgrade them to the requested default.
  if (saved == null || saved === "fast" || saved === "standard" || saved === "deep") {
    return { ...SHOP_AI_DEFAULT_CONFIG };
  }
  try {
    if (typeof saved === "string" && saved.startsWith("hank-v1:")) {
      return shopAiConfigSchema.parse(JSON.parse(saved.slice(8)));
    }
  } catch {
    // Reject unsupported saved choices rather than silently changing model or cost.
  }
  throw new Error(
    "Hank's saved model settings are invalid or unsupported. No AI request was sent.",
  );
}

export function shopAiConfigLabel(config: ShopAiConfig): string {
  const validated = shopAiConfigSchema.parse({
    model: config.model,
    reasoningEffort: config.reasoningEffort,
    fastMode: config.fastMode,
  });
  return `${validated.model} · ${validated.reasoningEffort} thinking · Fast ${validated.fastMode ? "on" : "off"}`;
}
/** Image creation model and size. Change here only. */
export const SHOP_AI_IMAGE_MODEL = "gpt-image-1";
export const SHOP_AI_IMAGE_SIZE = "1024x1024";

/** Hard cap on tool-call rounds per turn, so a bad loop cannot run away. */
export const SHOP_AI_MAX_TOOL_ROUNDS = 4;

/** How many stored messages are replayed as conversation history. */
export const SHOP_AI_HISTORY_LIMIT = 40;

/** Longest ordinary chat message a person can send. */
export const SHOP_AI_MAX_MESSAGE_CHARS = 25_000;
/** Where the subtle character counter starts showing. */
export const SHOP_AI_COUNTER_THRESHOLD = 20_000;
/**
 * Personality instructions are developer/system text, stored separately from
 * chat messages and deliberately given far more room.
 */
export const SHOP_AI_MAX_PERSONALITY_CHARS = 100_000;

/** Interface defaults for the assistant's identity. */
export const ASSISTANT_DEFAULTS = {
  name: "Hank",
  subtitle: "Shop Assistant",
} as const;
