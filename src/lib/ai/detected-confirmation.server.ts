import type { DetectedProposal, ShopAiTool, ShopAiToolContext } from "./tools.server";
import { METRIC_ACTIONS } from "./metric-proposals";

// These existing action executors otherwise apply material defaults that were not shown.
const DISPLAY_REQUIRED_DEFAULTS: Record<string, string[]> = {
  create_tire_order: ["quantity", "status"],
  send_staff_announcement: ["priority", "audience"],
};

interface FieldSchema {
  type?: string;
  properties?: Record<string, FieldSchema>;
  required?: string[];
  enum?: unknown[];
  items?: FieldSchema;
}

function typedValue(value: unknown, schema: FieldSchema, label: string): unknown {
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error(`${label} must contain an object.`);
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const child = schema.properties?.[key];
      if (!child) throw new Error(`Unsupported field ${label}.${key}.`);
      result[key] = typedValue(item, child, `${label}.${key}`);
    }
    for (const key of schema.required ?? [])
      if (result[key] === undefined) throw new Error(`${label}.${key} is required.`);
    return result;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value) || !schema.items) throw new Error(`${label} must contain a list.`);
    return value.map((item) => typedValue(item, schema.items!, label));
  }
  if (schema.type === "string" && typeof value !== "string")
    throw new Error(`${label} must be text.`);
  if (schema.type === "boolean" && typeof value !== "boolean")
    throw new Error(`${label} must be true or false.`);
  if (schema.type === "number" || schema.type === "integer") {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (schema.type === "integer" && !Number.isInteger(value))
    )
      throw new Error(`${label} must be a valid ${schema.type}.`);
  }
  if (!["string", "boolean", "number", "integer"].includes(schema.type ?? ""))
    throw new Error(`${label} has an unsupported action schema.`);
  if (schema.enum && !schema.enum.includes(value))
    throw new Error(`${label} has an unsupported value.`);
  return value;
}

/** Only the values displayed on a persisted card become action arguments. */
export function detectedProposalActions(
  proposal: DetectedProposal,
  findTool: (name: string) => ShopAiTool | undefined,
) {
  return proposal.records.map((record) => {
    const tool = findTool(record.tool);
    if (!tool?.mutating || METRIC_ACTIONS.includes(record.tool))
      throw new Error("Keep metric changes in their own metric confirmation card.");
    const schema = tool.parameters as FieldSchema;
    const args: Record<string, unknown> = {};
    for (const field of record.fields) {
      if (field.confidence === "unreadable")
        throw new Error(`Correct ${field.label} before confirming.`);
      if (!field.value?.trim()) continue;
      const key = field.label.trim().toLowerCase().replace(/\s+/g, "_");
      if (key === "confirmed" || args[key] !== undefined)
        throw new Error(`Remove the repeated or unsupported field ${field.label}.`);
      const child = schema.properties?.[key];
      if (!child) throw new Error(`Use the action field name for ${field.label}.`);
      const raw = field.value.trim();
      let value: unknown = raw;
      if (child.type === "number" || child.type === "integer") {
        const clean = raw.replace(/^\$/, "").replace(/%$/, "").trim();
        if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(clean))
          throw new Error(`${field.label} is not a valid number.`);
        value = Number(clean.replaceAll(",", ""));
      } else if (child.type === "boolean" || child.type === "object" || child.type === "array") {
        try {
          value = JSON.parse(raw);
        } catch {
          throw new Error(`${field.label} must contain valid ${child.type} data.`);
        }
      }
      args[key] = typedValue(value, child, field.label);
    }
    for (const key of [
      ...(schema.required ?? []),
      ...(DISPLAY_REQUIRED_DEFAULTS[record.tool] ?? []),
    ])
      if (key !== "confirmed" && args[key] === undefined)
        throw new Error(`The card needs ${key} before saving.`);
    if (Object.keys(args).length === 0) throw new Error("No readable change was provided.");
    return { tool: record.tool, args: { ...args, confirmed: true } };
  });
}

interface ConfirmationStore {
  // The module only receives scoped card persistence operations, never an admin client.
  claim: () => Promise<{ claimed: boolean; result?: GenericConfirmationResult | null }>;
  finish: (state: "completed" | "uncertain", result: GenericConfirmationResult) => Promise<void>;
  record: (entry: Record<string, unknown>) => Promise<void>;
}
export interface GenericConfirmationResult {
  ok: boolean;
  dataChanged: boolean;
  reply: string;
  saved: number;
  total: number;
  alreadySaved?: boolean;
}

/** A successful atomic card claim, never model text, authorizes exact image-derived actions. */
export async function confirmDetectedProposal(
  ctx: ShopAiToolContext,
  proposal: DetectedProposal,
  disabled: string[],
  findTool: (name: string) => ShopAiTool | undefined,
  store: ConfirmationStore,
): Promise<GenericConfirmationResult> {
  const actions = detectedProposalActions(proposal, findTool);
  const tools = actions.map((action) => {
    const tool = findTool(action.tool)!;
    if (disabled.includes(action.tool))
      throw new Error(`${action.tool} is disabled in Hank Settings.`);
    if (tool.permission && !ctx.can(tool.permission))
      throw new Error("You do not have permission to save these changes.");
    return tool;
  });
  const claim = await store.claim();
  if (!claim.claimed) {
    if (claim.result?.ok)
      return {
        ...claim.result,
        dataChanged: false,
        alreadySaved: true,
        reply: `Already saved. ${claim.result.reply}`,
      };
    return {
      ok: false,
      dataChanged: false,
      saved: claim.result?.saved ?? 0,
      total: actions.length,
      reply:
        claim.result?.reply ??
        "This card is already being saved or its result is uncertain. Check the relevant records before creating a new card; this card will not run again.",
    };
  }
  let saved = 0;
  try {
    for (const [index, action] of actions.entries()) {
      const result = await tools[index]!.execute(ctx, action.args);
      saved++;
      await store.record({
        tool: action.tool,
        status: "executed",
        confirmation_required: true,
        confirmed: true,
        source_type: proposal.source,
        target_table: result.targetTable ?? null,
        target_id: result.targetId ?? null,
        before_values: result.before ?? null,
        after_values: result.after ?? null,
        args: { ...action.args, confirmed_proposal_id: proposal.id, proposal_record: index },
      });
    }
    const result = {
      ok: true,
      dataChanged: saved > 0,
      saved,
      total: actions.length,
      reply: `Saved ${proposal.title}.\n${proposal.records
        .map(
          (record) =>
            `${record.label ?? record.tool}: ${record.fields
              .filter((field) => field.value)
              .map((field) => `${field.label}: ${field.value}`)
              .join(", ")}`,
        )
        .join("\n")}`,
    };
    await store.finish("completed", result);
    return result;
  } catch (error) {
    // Existing nonmetric tools can partially write before throwing. Never replay an uncertain write.
    const result = {
      ok: false,
      dataChanged: true,
      saved,
      total: actions.length,
      reply: `${saved} of ${actions.length} changes completed. ${error instanceof Error ? error.message : "The save could not be completed."} Some changes may already be saved. Check the relevant records before creating a new card; this card will not run again.`,
    };
    await store.finish("uncertain", result).catch(() => {});
    return result;
  }
}
