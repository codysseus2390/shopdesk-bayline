import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Printer,
  PencilLine,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { AccessGate } from "@/components/access-gate";
import { usePermissions } from "@/components/use-permissions";
import { getNumbersReport, prepareNumbersCorrection } from "@/lib/numbers.functions";
import { commitMetricWrite } from "@/lib/metric-write.functions";
import type { MetricWriteReview } from "@/lib/metric-write";
import {
  hasDraftChanges,
  noteDraftPatch,
  numericDraftPatch,
  toggleClearField,
} from "@/lib/metric-write-drafts";
import { MetricWriteReviewPanel } from "@/components/metric-write-review";
import { HistoryPanel } from "@/components/metric-history";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { csvCell } from "@/lib/csv-export";
import {
  formatDiff,
  formatMetric,
  formatPct,
  resolvePeriod,
  shiftPeriod,
  type PeriodKind,
  type ReportRow,
} from "@/lib/numbers-math";

export const Route = createFileRoute("/_authenticated/numbers")({
  head: () => ({
    meta: [
      { title: "Numbers — Bayline Hub" },
      {
        name: "description",
        content:
          "Weekly, monthly and yearly Bayline shop numbers with goals and year-over-year comparison.",
      },
      { property: "og:title", content: "Numbers — Bayline Hub" },
      {
        property: "og:description",
        content: "Shop performance reporting with goals and year-over-year change.",
      },
    ],
  }),
  component: () => (
    <AccessGate>
      <NumbersPage />
    </AccessGate>
  ),
});

const KINDS: { key: PeriodKind; label: string }[] = [
  { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly" },
];

function NumbersPage() {
  const perms = usePermissions();
  const navigate = useNavigate();
  const hash = useRouterState({ select: (state) => state.location.hash });
  const showingHistory = hash === "history";
  const fetchReport = useServerFn(getNumbersReport);
  const prepare = useServerFn(prepareNumbersCorrection);
  const commit = useServerFn(commitMetricWrite);
  const queryClient = useQueryClient();

  const [kind, setKind] = useState<PeriodKind>("monthly");
  const [anchor, setAnchor] = useState<string | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<MetricWriteReview | null>(null);
  const [clearFields, setClearFields] = useState<Set<string>>(() => new Set());
  const [clearNote, setClearNote] = useState(false);
  const operationLock = useRef(false);
  const requestId = useRef<string | null>(null);
  const previewToken = useRef<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const query = useQuery({
    queryKey: ["numbers", kind, anchor ?? "current"],
    queryFn: () => fetchReport({ data: anchor ? { kind, anchor } : { kind } }),
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });

  const report = query.data;
  const canEdit =
    !showingHistory && !query.error && perms.can("edit_dashboard_numbers") && kind !== "weekly";

  function move(delta: number) {
    if (operationLock.current) return;
    resetReview();
    const base = report ? report.range : resolvePeriod(kind, new Date().toISOString().slice(0, 10));
    setAnchor(shiftPeriod(base, delta).from);
    setEditing(false);
    setResult(null);
  }

  function switchKind(next: PeriodKind) {
    if (operationLock.current) return;
    resetReview();
    setKind(next);
    setAnchor(undefined);
    setEditing(false);
    setResult(null);
    if (showingHistory) navigate({ to: "/numbers", hash: "" });
  }

  function openHistory() {
    if (operationLock.current) return;
    resetReview();
    setEditing(false);
    setResult(null);
    navigate({ to: "/numbers", hash: "history" });
  }

  const summary = useMemo(
    () =>
      (report?.rows ?? []).filter((r) =>
        ["gross_profit", "car_count", "tires_sold", "mechanic_productivity"].includes(r.key),
      ),
    [report?.rows],
  );

  function resetReview() {
    setReview(null);
    requestId.current = null;
    previewToken.current = null;
  }

  function openEditor() {
    if (operationLock.current) return;
    // Blank inputs are intentional omissions, not rounded copies of report aggregates.
    setDraft({});
    setClearFields(new Set());
    setClearNote(false);
    setNote("");
    resetReview();
    setResult(null);
    setEditing(true);
  }

  const hasChanges = hasDraftChanges(draft, clearFields) || !!note.trim() || clearNote;
  const invalid = Object.entries(draft).some(
    ([key, value]) => !clearFields.has(key) && !!value.trim() && !Number.isFinite(Number(value)),
  );

  async function prepareCorrection() {
    if (!report || operationLock.current || !hasChanges || invalid) return;
    operationLock.current = true;
    setBusy(true);
    setResult(null);
    try {
      const numeric = numericDraftPatch(
        {
          sales: draft["sales"] ?? "",
          gross_profit: draft["gross_profit"] ?? "",
          tires_sold: draft["tires_sold"] ?? "",
          car_count: draft["car_count"] ?? "",
          ...(report.productivity_visible === false
            ? {}
            : { mechanic_productivity: draft["mechanic_productivity"] ?? "" }),
        },
        clearFields,
      );
      const productivity = (
        report.productivity_visible === false
          ? []
          : (report.entry_technicians ?? report.technicians)
      ).flatMap((technician) => {
        const key = "productivity:" + technician;
        const patch = numericDraftPatch(
          { value: draft[key] ?? "" },
          clearFields.has(key) ? new Set(["value"]) : new Set(),
        );
        const value = patch["value"];
        return value === undefined ? [] : [{ technician, value }];
      });
      requestId.current ??= crypto.randomUUID();
      const prepared = await prepare({
        data: {
          requestId: requestId.current,
          kind,
          anchor: report.range.from,
          ...numeric,
          productivity,
          ...noteDraftPatch(note, clearNote),
          ...(note.trim() && !clearNote ? { correction_note: note.trim() } : {}),
        },
      });
      previewToken.current = prepared.preview_id;
      setReview(prepared);
    } catch (err) {
      setResult({
        ok: false,
        text: err instanceof Error ? err.message : "The review could not be prepared.",
      });
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  }

  async function confirmCorrection() {
    if (!review || operationLock.current || previewToken.current !== review.preview_id) return;
    operationLock.current = true;
    setBusy(true);
    setResult(null);
    let saved: Awaited<ReturnType<typeof commit>> | null = null;
    try {
      saved = await commit({ data: { previewId: review.preview_id } });
    } catch (err) {
      setResult({
        ok: false,
        text:
          err instanceof Error ? err.message : "The save could not be verified. Retry this review.",
      });
      return;
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
    if (!saved) return;
    setResult({
      ok: saved.ok,
      text: saved.reply || (saved.ok ? "Saved." : "The correction could not be saved."),
    });
    if (saved.ok) {
      setEditing(false);
      resetReview();
    } else if (saved.conflict) resetReview();
    if (saved.ok || saved.dataChanged || saved.conflict) {
      void queryClient.invalidateQueries().catch(() => undefined);
    }
  }

  function exportCsv() {
    if (!report) return;
    const header = [
      "Metric",
      "Actual",
      "Goal",
      "Variance",
      "Variance %",
      "Previous year",
      "YoY change",
    ];
    const lines = [header.join(",")];
    for (const row of report.rows) {
      lines.push(
        [
          row.label,
          formatMetric(row.actual, row.format),
          formatMetric(row.goal, row.format),
          formatDiff(row.variance, row.format),
          formatPct(row.variance_pct),
          formatMetric(row.previous, row.format),
          `${formatDiff(row.yoy_diff, row.format)} / ${formatPct(row.yoy_pct)}`,
        ]
          .map((cell) => csvCell(cell))
          .join(","),
      );
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `bayline-demo-numbers-${report.range.from}-${report.range.to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell
      title="Numbers"
      subtitle="Actual against goal and the same period last year, from confirmed records."
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {KINDS.map((option) => (
            <Button
              key={option.key}
              size="sm"
              variant={!showingHistory && kind === option.key ? "default" : "outline"}
              className="rounded-full"
              onClick={() => switchKind(option.key)}
            >
              {option.label}
            </Button>
          ))}
          <Button
            size="sm"
            variant={showingHistory ? "default" : "outline"}
            className="rounded-full"
            onClick={openHistory}
          >
            History
          </Button>
          {!showingHistory && (
            <div className="ml-auto flex items-center gap-2">
              <Button
                size="icon"
                variant="outline"
                aria-label="Previous period"
                disabled={busy}
                onClick={() => move(-1)}
                className="rounded-full"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="min-w-[9rem] text-center font-display text-lg font-bold">
                {report?.range.label ?? "…"}
              </span>
              <Button
                size="icon"
                variant="outline"
                aria-label="Next period"
                disabled={busy}
                onClick={() => move(1)}
                className="rounded-full"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  resetReview();
                  setAnchor(undefined);
                  setEditing(false);
                }}
              >
                Current
              </Button>
            </div>
          )}
        </div>

        {showingHistory && <HistoryPanel />}

        {!showingHistory && query.isLoading && (
          <p className="text-muted-foreground">Loading confirmed records…</p>
        )}
        {!showingHistory && query.error && (
          <p className="text-destructive">
            {query.error instanceof Error ? query.error.message : "Could not load."}
          </p>
        )}

        {!showingHistory && report && (
          <>
            <p className="eyebrow">Key metrics</p>
            <div className="stagger-in grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {summary.map((row, i) => (
                <Card
                  key={row.key}
                  className={`relative overflow-hidden ${i === 0 ? "panel-glow-profit" : i === 3 ? "panel-glow-steel" : ""}`}
                >
                  <CardContent className="relative z-10 pt-5">
                    <p className="table-head">{row.label}</p>
                    <p className="mt-1 font-display text-3xl font-bold tracking-tight">
                      {formatMetric(row.actual, row.format)}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      {row.goal !== null && <span>{formatMetric(row.goal, row.format)} goal</span>}
                      {row.goal === null && <span>No goal set</span>}
                      {row.variance !== null && (
                        <>
                          <span className="text-border">·</span>
                          <span
                            className={
                              row.variance >= 0
                                ? "text-secondary font-medium"
                                : "text-destructive font-medium"
                            }
                          >
                            {formatDiff(row.variance, row.format)}
                          </span>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <CardTitle className="font-display">
                  {report.range.label} · compared with {report.previousRange.label}
                </CardTitle>
                <div className="flex flex-wrap gap-2 print:hidden">
                  <Button size="sm" variant="outline" onClick={() => window.print()}>
                    <Printer className="mr-1 h-4 w-4" /> Print
                  </Button>
                  <Button size="sm" variant="outline" onClick={exportCsv}>
                    <Download className="mr-1 h-4 w-4" /> CSV
                  </Button>
                  {kind === "weekly" && !query.error && perms.can("edit_dashboard_numbers") && (
                    <Button size="sm" asChild>
                      <Link to="/entry">
                        <PencilLine className="mr-1 h-4 w-4" /> Edit numbers
                      </Link>
                    </Button>
                  )}
                  {canEdit && (
                    <Button size="sm" onClick={openEditor}>
                      <PencilLine className="mr-1 h-4 w-4" /> Edit numbers
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[46rem] text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="table-head py-2 pr-4">Metric</th>
                        <th className="table-head py-2 pr-4">Actual</th>
                        <th className="table-head py-2 pr-4">Goal</th>
                        <th className="table-head py-2 pr-4">Variance</th>
                        <th className="table-head py-2 pr-4">{report.previousRange.label}</th>
                        <th className="table-head py-2 pr-4">YoY change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((row) => (
                        <MetricRow
                          key={row.key}
                          row={row}
                          editing={editing && row.key !== "gp_percent"}
                          value={draft[row.key] ?? ""}
                          clear={clearFields.has(row.key)}
                          disabled={busy}
                          onChange={(next) => {
                            setDraft((previous) => ({ ...previous, [row.key]: next }));
                            resetReview();
                          }}
                          onClear={(clear) => {
                            setClearFields((previous) =>
                              toggleClearField(previous, row.key, clear),
                            );
                            resetReview();
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">
                  {report.basis === "cumulative-snapshot"
                    ? `From the accepted ${kind === "yearly" ? "year" : "month"}-to-date record as of ${report.as_of}.`
                    : report.basis === "monthly-rollup"
                      ? `Rolled up from the accepted monthly totals through ${report.as_of}.`
                      : report.basis === "daily-sum"
                        ? `Sum of ${report.covered_days} confirmed day(s) through ${report.as_of}.`
                        : "No confirmed records for this period yet. Nothing is assumed to be zero."}{" "}
                  A dash means the number is not available — never treated as zero.
                </p>
                {report.comparison_note && (
                  <p className="text-xs text-muted-foreground">{report.comparison_note}</p>
                )}
                {report.coverage_note && (
                  <p className="text-xs text-muted-foreground">{report.coverage_note}</p>
                )}
                {report.productivity_visible === false && (
                  <p role="status" className="text-xs text-muted-foreground">
                    Mechanic production is restricted for your account.
                  </p>
                )}
                {!report.complete && report.incomplete_months.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Partial saved months: {report.incomplete_months.join(", ")}. These are not
                    full-month totals.
                  </p>
                )}
                {result && (
                  <p
                    role={result.ok ? "status" : "alert"}
                    className={`text-sm ${result.ok ? "text-muted-foreground" : "text-destructive"}`}
                  >
                    {result.text}
                  </p>
                )}
              </CardContent>
            </Card>

            {editing && (
              <Card className="print:hidden">
                <CardHeader>
                  <CardTitle className="font-display">Correct {report.range.label}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Enter only the values you want to change in the Actual column above. Empty boxes
                    keep current values; select Clear to remove one. Enter 0 for a verified zero.
                  </p>
                  <div className="space-y-1">
                    <Label htmlFor="correction-note">Correction note (optional)</Label>
                    <Input
                      id="correction-note"
                      value={note}
                      disabled={busy || clearNote}
                      placeholder="Corrected from TireShop report"
                      onChange={(e) => {
                        setNote(e.target.value);
                        resetReview();
                      }}
                    />
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Checkbox
                        aria-label="Clear correction note"
                        checked={clearNote}
                        disabled={busy}
                        onCheckedChange={(checked) => {
                          setClearNote(checked === true);
                          resetReview();
                        }}
                      />
                      Clear stored note
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    The previous record is kept and superseded. Gross profit % is worked out from
                    sales and gross profit.
                  </p>
                  {review && <MetricWriteReviewPanel review={review} />}
                  {invalid && (
                    <p role="alert" className="text-sm text-destructive">
                      Enter valid numbers before reviewing.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={review ? confirmCorrection : prepareCorrection}
                      disabled={busy || invalid || !hasChanges}
                    >
                      {busy
                        ? review
                          ? "Saving…"
                          : "Preparing review…"
                        : review
                          ? "Confirm and save"
                          : "Review correction"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setEditing(false);
                        resetReview();
                      }}
                      disabled={busy}
                    >
                      Cancel
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle className="font-display">Change history for this period</CardTitle>
              </CardHeader>
              <CardContent>
                {report.corrections.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No corrections recorded for {report.range.label}.
                  </p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {report.corrections.map((c) => (
                      <li key={c.id} className="rounded-xl border border-border/70 bg-muted/30 p-3">
                        <p className="font-semibold">
                          {c.field} · {c.business_date}
                        </p>
                        <p className="text-muted-foreground">
                          {c.previous_value ?? "Not updated"} → {c.new_value ?? "Not updated"} ·{" "}
                          {new Date(c.corrected_at).toLocaleString()}
                        </p>
                        {c.note && <p className="text-xs text-muted-foreground">Note: {c.note}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}

function MetricRow({
  row,
  editing = false,
  value = "",
  clear = false,
  disabled = false,
  onChange,
  onClear,
}: {
  row: ReportRow;
  editing?: boolean;
  value?: string;
  clear?: boolean;
  disabled?: boolean;
  onChange?: (next: string) => void;
  onClear?: (clear: boolean) => void;
}) {
  const up = (row.yoy_diff ?? 0) > 0;
  const down = (row.yoy_diff ?? 0) < 0;
  return (
    <tr className="border-b last:border-0">
      <td className="py-2 pr-4 font-semibold">
        {row.label}
        {row.adjusted && (
          <Badge variant="outline" className="ml-2 align-middle text-[10px]">
            Adjusted
          </Badge>
        )}
      </td>
      <td className="py-2 pr-4">
        {editing ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Current: {formatMetric(row.actual, row.format)}
            </p>
            <Input
              aria-label={row.label + " value"}
              inputMode="decimal"
              className="h-9 w-32"
              placeholder="Keep current"
              value={value}
              disabled={disabled || clear}
              onChange={(event) => onChange?.(event.target.value)}
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                aria-label={"Clear " + row.label}
                checked={clear}
                disabled={disabled}
                onCheckedChange={(checked) => onClear?.(checked === true)}
              />
              Clear stored value
            </label>
          </div>
        ) : (
          formatMetric(row.actual, row.format)
        )}
      </td>
      <td className="py-2 pr-4 text-muted-foreground">{formatMetric(row.goal, row.format)}</td>
      <td className="py-2 pr-4">
        {formatDiff(row.variance, row.format)}
        {row.variance_pct !== null && (
          <span className="text-muted-foreground"> / {formatPct(row.variance_pct)}</span>
        )}
      </td>
      <td className="py-2 pr-4 text-muted-foreground">{formatMetric(row.previous, row.format)}</td>
      <td className="py-2 pr-4">
        <span className="inline-flex items-center gap-1">
          {up && <TrendingUp className="h-3.5 w-3.5" aria-hidden />}
          {down && <TrendingDown className="h-3.5 w-3.5" aria-hidden />}
          {formatDiff(row.yoy_diff, row.format)}
          {row.yoy_pct !== null && (
            <span className="text-muted-foreground"> / {formatPct(row.yoy_pct)}</span>
          )}
        </span>
      </td>
    </tr>
  );
}
