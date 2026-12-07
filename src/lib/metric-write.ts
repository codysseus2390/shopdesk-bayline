import { z } from "zod";

const storedValues = z.record(z.string(), z.union([z.number(), z.string(), z.null()]));
export const metricWriteReviewSchema = z.object({
  preview_id: z.string().uuid(),
  origin: z.enum(["manual", "hank", "import"]),
  as_of: z.string(),
  records: z
    .array(
      z.object({
        target: z.object({
          table: z.string(),
          key: z.string(),
          business_date: z.string(),
          scope: z.string().optional(),
          technician: z.string().optional(),
          period_scope: z.string().optional(),
        }),
        expected_revision: z.string().nullable(),
        before: storedValues.nullable(),
        after: storedValues,
        changed_fields: z.array(z.string()),
        preserved_fields: z.array(z.string()),
        clear_fields: z.array(z.string()),
      }),
    )
    .min(1),
});
export type MetricWriteReview = z.infer<typeof metricWriteReviewSchema>;

export const metricWriteResultSchema = z.object({
  ok: z.boolean(),
  dataChanged: z.boolean(),
  reply: z.string(),
  saved: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  alreadySaved: z.boolean().optional(),
  conflict: z.boolean().optional(),
});
export type MetricWriteResult = z.infer<typeof metricWriteResultSchema>;
export interface MetricWriteAction {
  tool:
    | "save_shop_numbers"
    | "save_monthly_numbers"
    | "save_technician_productivity"
    | "correct_period_numbers";
  args: Record<string, unknown>;
}
