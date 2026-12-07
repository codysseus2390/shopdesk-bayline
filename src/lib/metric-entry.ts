import { z } from "zod";
import { resolvePeriod } from "./numbers-math";
import { SHOP_PRODUCTIVITY_TECHNICIAN } from "./productivity-math";
import type { MetricWriteAction } from "./metric-write";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const numberPatch = z.number().finite().nullable().optional();
const countPatch = z.number().int().nonnegative().nullable().optional();
const percentPatch = z.number().min(0).max(100).nullable().optional();
const patchFields = {
  sales: numberPatch,
  gross_profit: numberPatch,
  tires_sold: countPatch,
  car_count: countPatch,
  note: z.string().max(1000).nullable().optional(),
};
export const metricEntryInput = z.object({
  requestId: z.string().uuid(),
  business_date: date,
  scope: z.enum(["daily", "mtd", "ytd"]),
  ...patchFields,
  correction_note: z.string().max(1000).optional(),
});
export const numbersCorrectionInput = z.object({
  requestId: z.string().uuid(),
  kind: z.enum(["monthly", "yearly"]),
  anchor: date,
  ...patchFields,
  correction_note: z.string().max(1000).optional(),
  mechanic_productivity: percentPatch,
  productivity: z
    .array(
      z.object({
        technician: z.string().min(1).max(120),
        value: z.number().min(0).max(100).nullable(),
      }),
    )
    .max(40)
    .optional(),
});
export const mechanicEntryInput = z.object({
  requestId: z.string().uuid(),
  previous_day: date,
  period_anchor: date,
  entries: z
    .array(
      z.object({
        technician: z.string().trim().min(1).max(80),
        previous_day: percentPatch,
        weekly: percentPatch,
        monthly: percentPatch,
      }),
    )
    .min(1)
    .max(40),
});
const METRIC_PATCH_KEYS = [
  "sales",
  "gross_profit",
  "tires_sold",
  "car_count",
  "note",
  "correction_note",
] as const;
function metricPatch(
  data: z.infer<typeof metricEntryInput> | z.infer<typeof numbersCorrectionInput>,
) {
  const source = data as Record<string, unknown>;
  return Object.fromEntries(
    METRIC_PATCH_KEYS.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
  );
}
export function metricEntryActions(data: z.infer<typeof metricEntryInput>): MetricWriteAction[] {
  const patch = metricPatch(data);
  return Object.keys(patch).length
    ? [
        {
          tool: "save_shop_numbers",
          args: { business_date: data.business_date, scope: data.scope, ...patch },
        },
      ]
    : [];
}
export function numbersCorrectionActions(
  data: z.infer<typeof numbersCorrectionInput>,
  today: string,
): MetricWriteAction[] {
  const range = resolvePeriod(data.kind, data.anchor);
  const businessDate = range.to > today && range.from <= today ? today : range.to;
  const patch = metricPatch(data);
  const actions: MetricWriteAction[] = Object.keys(patch).length
    ? [
        {
          tool: "correct_period_numbers",
          args: {
            business_date: businessDate,
            scope: data.kind === "monthly" ? "mtd" : "ytd",
            ...patch,
          },
        },
      ]
    : [];
  const entries = [...(data.productivity ?? [])];
  if (data.mechanic_productivity !== undefined)
    entries.push({ technician: SHOP_PRODUCTIVITY_TECHNICIAN, value: data.mechanic_productivity });
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = entry.technician.trim().toLowerCase();
    if (seen.has(key)) throw new Error("Review each technician only once.");
    seen.add(key);
    actions.push({
      tool: "save_technician_productivity",
      args: {
        business_date: businessDate,
        technician: entry.technician,
        period_scope: data.kind,
        productivity_pct: entry.value,
      },
    });
  }
  return actions;
}
export function mechanicEntryActions(
  data: z.infer<typeof mechanicEntryInput>,
): MetricWriteAction[] {
  const seen = new Set<string>();
  const actions: MetricWriteAction[] = [];
  for (const entry of data.entries) {
    if (seen.has(entry.technician)) throw new Error("Review each technician only once.");
    seen.add(entry.technician);
    for (const [field, scope] of [
      ["previous_day", "daily"],
      ["weekly", "weekly"],
      ["monthly", "monthly"],
    ] as const) {
      if (entry[field] === undefined) continue;
      actions.push({
        tool: "save_technician_productivity",
        args: {
          technician: entry.technician,
          business_date: field === "previous_day" ? data.previous_day : data.period_anchor,
          period_scope: scope,
          productivity_pct: entry[field],
        },
      });
    }
  }
  return actions;
}
