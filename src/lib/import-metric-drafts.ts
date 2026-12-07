import { numericDraftPatch } from "./metric-write-drafts";
export interface ImportMetricDraft {
  business_date: string;
  scope: "" | "daily" | "mtd" | "ytd";
  sales: string;
  gross_profit: string;
  tires_sold: string;
  car_count: string;
  confidence: string;
  clear_fields: string[];
}
export function importMetricRows(rows: ImportMetricDraft[]) {
  if (!rows.length) throw new Error("Add a row before reviewing.");
  return rows.map((row) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.business_date))
      throw new Error("Every row needs a valid business date before reviewing.");
    if (!row.scope) throw new Error("Choose the report scope for every row.");
    const date = new Date(row.business_date + "T12:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== row.business_date)
      throw new Error("Use a real calendar date for every row.");
    const patch = numericDraftPatch(
      {
        sales: row.sales,
        gross_profit: row.gross_profit,
        tires_sold: row.tires_sold,
        car_count: row.car_count,
      },
      new Set(row.clear_fields),
    );
    if (!Object.keys(patch).length)
      throw new Error("Enter a value or choose an explicit clear for every row.");
    for (const [field, value] of Object.entries(patch)) {
      if (
        value !== null &&
        (value < 0 ||
          ((field === "tires_sold" || field === "car_count") && !Number.isInteger(value)))
      )
        throw new Error("Use nonnegative values and whole numbers for tires and cars.");
    }
    return {
      business_date: row.business_date,
      scope: row.scope,
      ...patch,
      flags: row.confidence === "high" ? [] : ["confidence:" + row.confidence],
    };
  });
}
