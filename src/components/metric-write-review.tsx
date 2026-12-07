import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MetricWriteReview } from "@/lib/metric-write";

const LABELS: Record<string, string> = {
  sales: "Sales",
  gross_profit: "Gross profit",
  tires_sold: "Tires sold",
  car_count: "Car count",
  cars: "Car count",
  productivity_pct: "Production %",
  hours_billed: "Hours billed",
  hours_worked: "Hours worked",
  note: "Note",
};

function fieldLabel(key: string) {
  return LABELS[key] ?? key.replace(/_/g, " ");
}

function displayed(value: number | string | null | undefined) {
  return value === null || value === undefined ? "Not updated" : String(value);
}

export function MetricWriteReviewPanel({ review }: { review: MetricWriteReview }) {
  return (
    <div className="space-y-3" aria-label="Server review">
      <p className="text-xs text-muted-foreground">
        Reviewed against the stored records as of {review.as_of}.
      </p>
      {review.records.map((record) => (
        <section key={record.target.key} className="rounded-xl border border-border p-3">
          <p className="text-sm font-semibold">
            {record.target.technician ? record.target.technician + " · " : ""}
            {record.target.business_date}
            {record.target.scope ? " · " + record.target.scope : ""}
            {record.target.period_scope ? " · " + record.target.period_scope : ""}
          </p>
          {!record.before && (
            <p className="mt-1 text-xs text-muted-foreground">No stored record yet.</p>
          )}
          <dl className="mt-2 space-y-2">
            {Object.keys(record.after).map((key) => {
              const clear = record.clear_fields.includes(key);
              const preserved = record.preserved_fields.includes(key);
              const changed = record.changed_fields.includes(key);
              return (
                <div key={key} className="flex flex-wrap items-start justify-between gap-2 text-sm">
                  <dt className="text-muted-foreground">{fieldLabel(key)}</dt>
                  <dd className="text-right">
                    <span>{displayed(record.before?.[key])}</span>
                    <span aria-hidden="true"> → </span>
                    <span className="font-semibold">
                      {clear ? "No value" : displayed(record.after[key])}
                    </span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {clear
                        ? "Clear value"
                        : preserved
                          ? "Keep current"
                          : changed
                            ? "Change"
                            : "Unchanged"}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">
        Confirm saves this review. If a record changes first, review again before saving.
      </p>
    </div>
  );
}

export function ClearableMetricInput({
  label,
  value,
  clear,
  disabled = false,
  onChange,
  onClear,
}: {
  label: string;
  value: string;
  clear: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  onClear: (clear: boolean) => void;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Input
        aria-label={label}
        inputMode="decimal"
        value={value}
        disabled={disabled || clear}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Keep current"
      />
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <Checkbox
          aria-label={"Clear " + label}
          checked={clear}
          disabled={disabled}
          onCheckedChange={(checked) => onClear(checked === true)}
        />
        Clear stored value
      </label>
    </div>
  );
}
