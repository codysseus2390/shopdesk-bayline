import { z } from "zod";
import { metricWriteReviewSchema } from "../metric-write";

/** The displayed fields are the payload; never accept hidden action arguments. */
export const metricProposalSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  review: metricWriteReviewSchema.optional(),
  records: z
    .array(
      z.object({
        label: z.string().nullable(),
        tool: z.string(),
        fields: z.array(
          z.object({
            label: z.string(),
            value: z.string().nullable(),
            confidence: z.enum(["clear", "uncertain", "unreadable"]),
            operation: z.enum(["set", "clear"]).optional(),
          }),
        ),
      }),
    )
    .min(1)
    .max(25),
});
export type MetricProposal = z.infer<typeof metricProposalSchema>;
export const METRIC_ACTIONS = [
  "save_monthly_numbers",
  "save_shop_numbers",
  "save_technician_productivity",
];
export function isMetricProposal(proposal: Pick<MetricProposal, "records">) {
  return (
    proposal.records.length > 0 && proposal.records.every((r) => METRIC_ACTIONS.includes(r.tool))
  );
}

const aliases: Record<string, string> = {
  sales: "sales",
  "total sales": "sales",
  "order sales": "sales",
  "sales order sales": "sales",
  "gross profit": "gross_profit",
  "order profit": "gross_profit",
  "gross profit order profit": "gross_profit",
  gp: "gross_profit",
  "tires sold": "tires_sold",
  tires: "tires_sold",
  "car count": "car_count",
  cars: "car_count",
  year: "year",
  month: "month",
  "business date": "business_date",
  date: "business_date",
  scope: "scope",
  "report scope": "scope",
  "period scope": "period_scope",
  technician: "technician",
  mechanic: "technician",
  "technician name": "technician",
  "productivity pct": "productivity_pct",
  productivity: "productivity_pct",
  "productivity percentage": "productivity_pct",
  "hours billed": "hours_billed",
  "hours worked": "hours_worked",
  note: "note",
  "correction note": "correction_note",
  "correction reason": "correction_note",
  "gp per car": "derived",
  "gross profit per car": "derived",
  "gp percent": "derived",
  "gross profit percentage": "derived",
};
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function numberValue(value: string, integer = false) {
  const clean = value.trim().replace(/^\$/, "").replace(/%$/, "").trim();
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(clean))
    throw new Error(`“${value}” is not a valid number. Edit the card first.`);
  const parsed = Number(clean.replaceAll(",", ""));
  if (!Number.isFinite(parsed) || (integer && !Number.isInteger(parsed)))
    throw new Error(`“${value}” must be a whole number.`);
  return parsed;
}

/** Convert only explicit dates/values shown on the card. No current-date fallback. */
export function metricProposalActions(raw: unknown, today: string) {
  const proposal = metricProposalSchema.parse(raw);
  if (!isMetricProposal(proposal))
    throw new Error("This card contains an unsupported metric action.");
  return proposal.records.map((record) => {
    const values: Record<string, string | null> = {};
    const allowed = new Set(
      record.tool === "save_monthly_numbers"
        ? [
            "sales",
            "gross_profit",
            "tires_sold",
            "car_count",
            "year",
            "month",
            "note",
            "correction_note",
            "derived",
          ]
        : record.tool === "save_shop_numbers"
          ? [
              "sales",
              "gross_profit",
              "tires_sold",
              "car_count",
              "business_date",
              "scope",
              "note",
              "derived",
            ]
          : [
              "productivity_pct",
              "hours_billed",
              "hours_worked",
              "car_count",
              "technician",
              "business_date",
              "period_scope",
              "note",
            ],
    );
    for (const field of record.fields) {
      if (field.operation !== "clear" && !field.value?.trim()) continue;
      const normalized = field.label
        .toLowerCase()
        .replace(/[_/%()-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const key = aliases[normalized];
      if (!key)
        throw new Error(`Unrecognized field “${field.label}”. Ask Hank for a corrected card.`);
      if (!allowed.has(key))
        throw new Error(
          `Field “${field.label}” does not apply to this record. Ask Hank for a corrected card.`,
        );
      if (
        field.operation === "clear" &&
        ![
          "sales",
          "gross_profit",
          "tires_sold",
          "car_count",
          "productivity_pct",
          "hours_billed",
          "hours_worked",
          "note",
        ].includes(key)
      )
        throw new Error(`The card cannot clear ${field.label}.`);
      if (key === "derived") continue;
      if (values[key] !== undefined)
        throw new Error(`The card repeats ${field.label}. Correct it before saving.`);
      if (field.confidence === "unreadable")
        throw new Error(`Correct ${field.label} before saving.`);
      if (field.operation === "clear" && (field.confidence !== "clear" || field.value !== null))
        throw new Error(
          `An explicit clear for ${field.label} must have a clear confidence and no value.`,
        );
      values[key] = field.operation === "clear" ? null : field.value!.trim();
    }
    const heading = record.label || proposal.title;
    const args: Record<string, unknown> = { confirmed: true };
    const numericFields =
      record.tool === "save_technician_productivity"
        ? ["productivity_pct", "hours_billed", "hours_worked", "car_count"]
        : ["sales", "gross_profit", "tires_sold", "car_count"];
    for (const key of numericFields) {
      if (values[key] !== undefined)
        args[key === "car_count" && record.tool === "save_technician_productivity" ? "cars" : key] =
          values[key] === null
            ? null
            : numberValue(values[key], ["car_count", "tires_sold"].includes(key));
    }
    if (values["note"] !== undefined) args["note"] = values["note"];
    if (values["correction_note"] !== undefined)
      args["correction_note"] = values["correction_note"];
    if (Object.keys(args).length === 1) throw new Error("No readable metric values were provided.");
    if (record.tool === "save_monthly_numbers") {
      const namedMonth = heading
        .toLowerCase()
        .match(new RegExp(`\\b(${months.join("|")})\\s+(20\\d{2})\\b`));
      const isoMonth = heading.match(/\b(20\d{2})-(\d{2})(?:-\d{2})?\b/);
      const year = values["year"]
        ? numberValue(values["year"], true)
        : Number(namedMonth?.[2] ?? isoMonth?.[1]);
      const month = values["month"]
        ? numberValue(values["month"], true)
        : namedMonth
          ? months.indexOf(namedMonth[1]!) + 1
          : Number(isoMonth?.[2]);
      if (
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2100 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      )
        throw new Error("The card needs an explicit month and year before saving.");
      const headingYear = Number(namedMonth?.[2] ?? isoMonth?.[1]);
      const headingMonth = namedMonth ? months.indexOf(namedMonth[1]!) + 1 : Number(isoMonth?.[2]);
      if (
        (Number.isFinite(headingYear) && headingYear !== year) ||
        (Number.isFinite(headingMonth) && headingMonth !== month) ||
        (namedMonth &&
          isoMonth &&
          (Number(namedMonth[2]) !== Number(isoMonth[1]) ||
            months.indexOf(namedMonth[1]!) + 1 !== Number(isoMonth[2])))
      )
        throw new Error(
          "The displayed heading and month/year disagree. Ask Hank for a corrected card.",
        );
      const prefix = `${year}-${String(month).padStart(2, "0")}`;
      if (prefix > today.slice(0, 7))
        throw new Error("Numbers cannot be saved for a future month.");
      const { confirmed: _confirmed, ...numbers } = args;
      return {
        tool: record.tool,
        args: { confirmed: true, months: [{ year, month, ...numbers }] } as Record<string, unknown>,
      };
    }
    const headingDates = [...heading.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map((match) => match[0]);
    const date = values["business_date"] ?? headingDates[0];
    if (headingDates.some((shown) => shown !== date))
      throw new Error(
        "The displayed heading and business date disagree. Ask Hank for a corrected card.",
      );
    if (
      !date ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw new Error("The card needs a valid business date (YYYY-MM-DD).");
    if (date > today) throw new Error("Numbers cannot be saved for a future date.");
    args["business_date"] = date;
    if (record.tool === "save_shop_numbers") {
      const scope = values["scope"] ?? heading.toLowerCase().match(/\b(daily|mtd|ytd)\b/)?.[1];
      if (!scope || !["daily", "mtd", "ytd"].includes(scope))
        throw new Error("The card needs an explicit scope: daily, mtd or ytd.");
      const headingScopes = [...heading.toLowerCase().matchAll(/\b(daily|mtd|ytd)\b/g)].map(
        (match) => match[1],
      );
      if (headingScopes.some((shown) => shown !== scope))
        throw new Error(
          "The displayed heading and report scope disagree. Ask Hank for a corrected card.",
        );
      args["scope"] = scope;
    } else {
      if (/\b(mtd|ytd)\b/i.test(heading))
        throw new Error("Technician cards need daily, weekly, monthly or yearly period scope.");
      if (!values["technician"]) throw new Error("The card needs the technician's name.");
      args["technician"] = values["technician"];
      const headingPeriods = [
        ...heading.toLowerCase().matchAll(/\b(daily|weekly|monthly|yearly)\b/g),
      ].map((match) => match[1]);
      const periodScope = values["period_scope"] ?? headingPeriods[0] ?? "daily";
      if (!["daily", "weekly", "monthly", "yearly"].includes(periodScope))
        throw new Error("The card needs daily, weekly, monthly or yearly period scope.");
      if (headingPeriods.some((shown) => shown !== periodScope))
        throw new Error("The displayed heading and technician period scope disagree.");
      if (values["period_scope"] !== undefined || headingPeriods.length)
        args["period_scope"] = periodScope;
    }
    return { tool: record.tool, args };
  });
}
