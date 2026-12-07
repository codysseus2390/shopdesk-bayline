import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { prepareMetricEntry } from "@/lib/metrics.functions";
import { commitMetricWrite } from "@/lib/metric-write.functions";
import type { MetricWriteReview } from "@/lib/metric-write";
import {
  hasDraftChanges,
  noteDraftPatch,
  numericDraftPatch,
  toggleClearField,
} from "@/lib/metric-write-drafts";
import {
  ClearableMetricInput as Field,
  MetricWriteReviewPanel,
} from "@/components/metric-write-review";
import { Checkbox } from "@/components/ui/checkbox";
import {
  getMechanicProductivityEntry,
  prepareMechanicProductivityEntry,
} from "@/lib/numbers.functions";
import { AppShell } from "@/components/app-shell";
import { AccessGate } from "@/components/access-gate";
import { useDashboard } from "./hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount, formatCurrency } from "@/lib/metrics-math";
import { MECHANICS } from "@/lib/mechanics";

export const Route = createFileRoute("/_authenticated/entry")({
  head: () => ({
    meta: [
      { title: "Daily entry — Bayline Hub" },
      {
        name: "description",
        content: "Enter and confirm Bayline daily, month-to-date or year-to-date numbers.",
      },
      { property: "og:title", content: "Daily entry — Bayline Hub" },
      { property: "og:description", content: "Enter and confirm shop numbers by hand." },
    ],
  }),
  component: () => (
    <AccessGate>
      <EntryPage />
    </AccessGate>
  ),
});

type Draft = {
  business_date: string;
  scope: "daily" | "mtd" | "ytd";
  sales: string;
  gross_profit: string;
  tires_sold: string;
  car_count: string;
  note: string;
  correction_note: string;
};

type MechanicDraft = Record<string, { previous_day: string; weekly: string; monthly: string }>;

const blankMechanics = (): MechanicDraft =>
  Object.fromEntries(
    MECHANICS.map((technician) => [technician, { previous_day: "", weekly: "", monthly: "" }]),
  ) as MechanicDraft;

function EntryPage() {
  const dashboard = useDashboard();
  const prepare = useServerFn(prepareMetricEntry);
  const commit = useServerFn(commitMetricWrite);
  const fetchMechanics = useServerFn(getMechanicProductivityEntry);
  const prepareMechanics = useServerFn(prepareMechanicProductivityEntry);
  const queryClient = useQueryClient();
  const today = dashboard.data?.today ?? "";

  const [draft, setDraft] = useState<Draft>({
    business_date: today,
    scope: "daily",
    sales: "",
    gross_profit: "",
    tires_sold: "",
    car_count: "",
    note: "",
    correction_note: "",
  });
  const [stage, setStage] = useState<"edit" | "review">("edit");
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<MetricWriteReview | null>(null);
  const [clearFields, setClearFields] = useState<Set<string>>(() => new Set());
  const [clearNote, setClearNote] = useState(false);
  const shopLock = useRef(false);
  const shopRequest = useRef<string | null>(null);
  const shopPreview = useRef<string | null>(null);
  const [mechanicDraft, setMechanicDraft] = useState<MechanicDraft>(blankMechanics);
  const [mechanicStage, setMechanicStage] = useState<"edit" | "review">("edit");
  const [mechanicSaved, setMechanicSaved] = useState<string | null>(null);
  const [mechanicProblem, setMechanicProblem] = useState<string | null>(null);
  const [mechanicBusy, setMechanicBusy] = useState(false);
  const [mechanicReview, setMechanicReview] = useState<MetricWriteReview | null>(null);
  const [mechanicClear, setMechanicClear] = useState<Set<string>>(() => new Set());
  const mechanicLock = useRef(false);
  const mechanicRequest = useRef<string | null>(null);
  const mechanicPreview = useRef<string | null>(null);

  const mechanicNames = dashboard.data?.mechanics ? dashboard.data.mechanics.names : [...MECHANICS];
  const date = draft.business_date || today;
  const shopDraft = {
    sales: draft.sales,
    gross_profit: draft.gross_profit,
    tires_sold: draft.tires_sold,
    car_count: draft.car_count,
  };
  const shopHasChanges =
    hasDraftChanges(shopDraft, clearFields) || !!draft.note.trim() || clearNote;
  const invalid =
    Object.entries(shopDraft).some(
      ([field, value]) =>
        !clearFields.has(field) && value.trim() !== "" && !Number.isFinite(Number(value)),
    ) || !/^\d{4}-\d{2}-\d{2}$/.test(date);

  const existing = dashboard.data?.recent.find(
    (r) => r.business_date === date && r.scope === draft.scope,
  );
  const mechanicDate = dashboard.data?.previousDay ?? "";
  const mechanicPeriodAnchor = dashboard.data?.today ?? "";
  const mechanicQuery = useQuery({
    queryKey: ["mechanic-entry", mechanicDate, mechanicPeriodAnchor],
    queryFn: () =>
      fetchMechanics({ data: { previous_day: mechanicDate, period_anchor: mechanicPeriodAnchor } }),
    enabled:
      dashboard.data?.productivity_visible === true &&
      /^\d{4}-\d{2}-\d{2}$/.test(mechanicDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(mechanicPeriodAnchor),
    staleTime: 0,
  });

  const mechanicHasChanges =
    mechanicClear.size > 0 ||
    Object.values(mechanicDraft).some((entry) =>
      Object.values(entry).some((value) => value.trim() !== ""),
    );
  const mechanicInvalid = Object.entries(mechanicDraft).some(([technician, entry]) =>
    Object.entries(entry).some(
      ([field, raw]) =>
        !mechanicClear.has(technician + "|" + field) &&
        raw.trim() !== "" &&
        (!Number.isFinite(Number(raw)) || Number(raw) < 0 || Number(raw) > 100),
    ),
  );

  function clearShopReview() {
    setReview(null);
    setStage("edit");
    shopRequest.current = null;
    shopPreview.current = null;
  }
  function changeDraft(next: Draft) {
    setDraft(next);
    clearShopReview();
  }
  function clearMechanicReview() {
    setMechanicReview(null);
    setMechanicStage("edit");
    mechanicRequest.current = null;
    mechanicPreview.current = null;
  }
  function mechanicFields(name: string) {
    return mechanicDraft[name] ?? { previous_day: "", weekly: "", monthly: "" };
  }
  function changeMechanicDraft(
    technician: string,
    field: "previous_day" | "weekly" | "monthly",
    value: string,
  ) {
    setMechanicDraft((previous) => {
      const current = previous[technician] ?? { previous_day: "", weekly: "", monthly: "" };
      return { ...previous, [technician]: { ...current, [field]: value } };
    });
    clearMechanicReview();
  }

  async function prepareSave() {
    if (shopLock.current || invalid || !shopHasChanges) return;
    shopLock.current = true;
    setBusy(true);
    setProblem(null);
    setSaved(null);
    try {
      shopRequest.current ??= crypto.randomUUID();
      const prepared = await prepare({
        data: {
          requestId: shopRequest.current,
          business_date: date,
          scope: draft.scope,
          ...numericDraftPatch(shopDraft, clearFields),
          ...noteDraftPatch(draft.note, clearNote),
          ...(draft.correction_note.trim()
            ? { correction_note: draft.correction_note.trim() }
            : {}),
        },
      });
      shopPreview.current = prepared.preview_id;
      setReview(prepared);
      setStage("review");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "The review could not be prepared.");
    } finally {
      shopLock.current = false;
      setBusy(false);
    }
  }

  async function confirmSave() {
    if (shopLock.current || !review || shopPreview.current !== review.preview_id) return;
    shopLock.current = true;
    setBusy(true);
    setProblem(null);
    setSaved(null);
    let result: Awaited<ReturnType<typeof commit>> | null = null;
    try {
      result = await commit({ data: { previewId: review.preview_id } });
    } catch (err) {
      setProblem(
        err instanceof Error ? err.message : "The save could not be verified. Retry this review.",
      );
      return;
    } finally {
      shopLock.current = false;
      setBusy(false);
    }
    if (!result) return;
    if (!result.ok) {
      setProblem(result.reply || "The correction could not be saved.");
      if (result.conflict) clearShopReview();
    } else {
      setSaved(result.reply);
      clearShopReview();
      setDraft((previous) => ({
        ...previous,
        sales: "",
        gross_profit: "",
        tires_sold: "",
        car_count: "",
        note: "",
        correction_note: "",
      }));
      setClearFields(new Set());
      setClearNote(false);
    }
    if (result.ok || result.dataChanged || result.conflict) {
      void queryClient.invalidateQueries().catch(() => undefined);
    }
  }

  async function prepareMechanicSave() {
    if (mechanicLock.current || mechanicInvalid || !mechanicHasChanges) return;
    mechanicLock.current = true;
    setMechanicBusy(true);
    setMechanicProblem(null);
    setMechanicSaved(null);
    try {
      const entries = mechanicNames.flatMap((technician) => {
        const fields = mechanicDraft[technician] ?? { previous_day: "", weekly: "", monthly: "" };
        const selected = new Set(
          Object.keys(fields).filter((field) => mechanicClear.has(technician + "|" + field)),
        );
        const patch = numericDraftPatch(fields, selected);
        return Object.keys(patch).length ? [{ technician, ...patch }] : [];
      });
      mechanicRequest.current ??= crypto.randomUUID();
      const prepared = await prepareMechanics({
        data: {
          requestId: mechanicRequest.current,
          previous_day: mechanicDate,
          period_anchor: mechanicPeriodAnchor,
          entries,
        },
      });
      mechanicPreview.current = prepared.preview_id;
      setMechanicReview(prepared);
      setMechanicStage("review");
    } catch (err) {
      setMechanicProblem(err instanceof Error ? err.message : "The review could not be prepared.");
    } finally {
      mechanicLock.current = false;
      setMechanicBusy(false);
    }
  }

  async function confirmMechanicSave() {
    if (
      mechanicLock.current ||
      !mechanicReview ||
      mechanicPreview.current !== mechanicReview.preview_id
    )
      return;
    mechanicLock.current = true;
    setMechanicBusy(true);
    setMechanicProblem(null);
    setMechanicSaved(null);
    let result: Awaited<ReturnType<typeof commit>> | null = null;
    try {
      result = await commit({ data: { previewId: mechanicReview.preview_id } });
    } catch (err) {
      setMechanicProblem(
        err instanceof Error ? err.message : "The save could not be verified. Retry this review.",
      );
      return;
    } finally {
      mechanicLock.current = false;
      setMechanicBusy(false);
    }
    if (!result) return;
    if (!result.ok) {
      setMechanicProblem(result.reply || "The correction could not be saved.");
      if (result.conflict) clearMechanicReview();
    } else {
      setMechanicSaved(result.reply);
      clearMechanicReview();
      setMechanicDraft(blankMechanics());
      setMechanicClear(new Set());
    }
    if (result.ok || result.dataChanged || result.conflict) {
      void queryClient.invalidateQueries().catch(() => undefined);
    }
  }

  return (
    <AppShell
      title="Daily entry"
      subtitle="Manual numbers are saved with the business date, scope and your account."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary/60 to-secondary/40" />
          <CardHeader>
            <p className="eyebrow">Manual entry</p>
            <CardTitle className="font-display text-xl">Enter numbers</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="date">Business date (shop day)</Label>
                <Input
                  id="date"
                  type="date"
                  value={date}
                  disabled={busy}
                  onChange={(e) => changeDraft({ ...draft, business_date: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="scope">Report scope</Label>
                <select
                  id="scope"
                  className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                  value={draft.scope}
                  disabled={busy}
                  onChange={(e) =>
                    changeDraft({ ...draft, scope: e.target.value as Draft["scope"] })
                  }
                >
                  <option value="daily">Daily total for that day</option>
                  <option value="mtd">Month-to-date total</option>
                  <option value="ytd">Year-to-date total</option>
                </select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field
                label="Sales ($)"
                value={draft.sales}
                clear={clearFields.has("sales")}
                disabled={busy}
                onChange={(v) => changeDraft({ ...draft, sales: v })}
                onClear={(clear) => {
                  setClearFields((previous) => toggleClearField(previous, "sales", clear));
                  clearShopReview();
                }}
              />
              <Field
                label="Gross profit ($)"
                value={draft.gross_profit}
                clear={clearFields.has("gross_profit")}
                disabled={busy}
                onChange={(v) => changeDraft({ ...draft, gross_profit: v })}
                onClear={(clear) => {
                  setClearFields((previous) => toggleClearField(previous, "gross_profit", clear));
                  clearShopReview();
                }}
              />
              <Field
                label="Tires sold"
                value={draft.tires_sold}
                clear={clearFields.has("tires_sold")}
                disabled={busy}
                onChange={(v) => changeDraft({ ...draft, tires_sold: v })}
                onClear={(clear) => {
                  setClearFields((previous) => toggleClearField(previous, "tires_sold", clear));
                  clearShopReview();
                }}
              />
              <Field
                label="Car count"
                value={draft.car_count}
                clear={clearFields.has("car_count")}
                disabled={busy}
                onChange={(v) => changeDraft({ ...draft, car_count: v })}
                onClear={(clear) => {
                  setClearFields((previous) => toggleClearField(previous, "car_count", clear));
                  clearShopReview();
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Empty boxes keep stored numbers unchanged. Select Clear to remove a stored value.
              Enter 0 only when the number is really zero.
            </p>
            <div className="space-y-2">
              <Label htmlFor="note">Note (optional)</Label>
              <Textarea
                id="note"
                value={draft.note}
                disabled={busy || clearNote}
                onChange={(e) => changeDraft({ ...draft, note: e.target.value })}
              />
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  aria-label="Clear stored note"
                  checked={clearNote}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    setClearNote(checked === true);
                    clearShopReview();
                  }}
                />
                Clear stored note
              </label>
            </div>
            {existing && (
              <div className="space-y-2 rounded-md border border-border bg-muted p-3">
                <p className="text-sm font-semibold">
                  A confirmed record already exists for {date} ({draft.scope}).
                </p>
                <p className="text-xs text-muted-foreground">
                  Current: {formatCurrency(existing.gross_profit)} GP ·{" "}
                  {formatCount(existing.tires_sold)} tires · {formatCount(existing.car_count)} cars.
                  Review shows exactly which values change and keeps the old record in history.
                </p>
                <Label htmlFor="reason">Reason for the correction</Label>
                <Input
                  id="reason"
                  value={draft.correction_note}
                  disabled={busy}
                  onChange={(e) => changeDraft({ ...draft, correction_note: e.target.value })}
                />
              </div>
            )}
            <Button disabled={invalid || busy || !shopHasChanges} onClick={prepareSave}>
              {busy && stage === "edit" ? "Preparing review…" : "Review before saving"}
            </Button>
            {invalid && (
              <p className="text-sm text-destructive">
                Check the date and that every number is numeric.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <p className="eyebrow">Review</p>
            <CardTitle className="font-display text-xl">Review and confirm</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {stage === "edit" && !saved && (
              <p className="text-sm text-muted-foreground">
                Fill the form, then review here before anything is saved.
              </p>
            )}
            {stage === "review" && review && (
              <>
                <MetricWriteReviewPanel review={review} />
                <div className="flex gap-2">
                  <Button onClick={confirmSave} disabled={busy}>
                    {busy ? "Saving…" : "Confirm and save"}
                  </Button>
                  <Button variant="outline" onClick={clearShopReview} disabled={busy}>
                    Back
                  </Button>
                </div>
              </>
            )}
            {saved && <p className="rounded-md bg-accent/20 p-3 text-sm font-semibold">{saved}</p>}
            {problem && (
              <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                {problem}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {dashboard.data?.productivity_visible === false && (
        <p role="status" className="mt-6 text-sm text-muted-foreground">
          Mechanic production is restricted for your account.
        </p>
      )}
      {dashboard.data?.productivity_visible === true && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card className="relative overflow-hidden">
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-secondary/60 to-primary/40" />
            <CardHeader>
              <p className="eyebrow">Production</p>
              <CardTitle className="font-display text-xl">Mechanic production</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Enter the production percentage for the previous day, current week, and current
                month. Empty boxes keep current percentages; select Clear to remove one.
              </p>
              <p className="rounded-md bg-muted p-3 text-sm font-semibold">
                Previous day: {mechanicDate || "Loading…"} · Weekly and monthly use the current
                periods
              </p>
              {mechanicNames.map((technician) => (
                <div key={technician} className="space-y-3 rounded-md border border-border p-3">
                  <p className="font-semibold">{technician}</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field
                      label={technician + " Previous day %"}
                      value={mechanicFields(technician).previous_day}
                      clear={mechanicClear.has(technician + "|previous_day")}
                      disabled={mechanicBusy}
                      onChange={(value) => changeMechanicDraft(technician, "previous_day", value)}
                      onClear={(clear) => {
                        setMechanicClear((previous) =>
                          toggleClearField(previous, technician + "|previous_day", clear),
                        );
                        clearMechanicReview();
                      }}
                    />
                    <Field
                      label={technician + " Weekly %"}
                      value={mechanicFields(technician).weekly}
                      clear={mechanicClear.has(technician + "|weekly")}
                      disabled={mechanicBusy}
                      onChange={(value) => changeMechanicDraft(technician, "weekly", value)}
                      onClear={(clear) => {
                        setMechanicClear((previous) =>
                          toggleClearField(previous, technician + "|weekly", clear),
                        );
                        clearMechanicReview();
                      }}
                    />
                    <Field
                      label={technician + " Monthly %"}
                      value={mechanicFields(technician).monthly}
                      clear={mechanicClear.has(technician + "|monthly")}
                      disabled={mechanicBusy}
                      onChange={(value) => changeMechanicDraft(technician, "monthly", value)}
                      onClear={(clear) => {
                        setMechanicClear((previous) =>
                          toggleClearField(previous, technician + "|monthly", clear),
                        );
                        clearMechanicReview();
                      }}
                    />
                  </div>
                </div>
              ))}
              <Button
                disabled={
                  mechanicInvalid ||
                  mechanicBusy ||
                  !mechanicHasChanges ||
                  !/^\d{4}-\d{2}-\d{2}$/.test(mechanicDate)
                }
                onClick={prepareMechanicSave}
              >
                Review mechanic production
              </Button>
              {mechanicInvalid && (
                <p className="text-sm text-destructive">Enter percentages from 0 to 100.</p>
              )}
              {mechanicQuery.error && (
                <p className="text-sm text-destructive">
                  {mechanicQuery.error instanceof Error
                    ? mechanicQuery.error.message
                    : "Could not load mechanic production."}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <p className="eyebrow">Review</p>
              <CardTitle className="font-display text-xl">Review mechanic production</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {mechanicStage === "edit" && !mechanicSaved && (
                <p className="text-sm text-muted-foreground">
                  Enter the percentages, then review here before anything is saved.
                </p>
              )}
              {mechanicStage === "review" && mechanicReview && (
                <>
                  <MetricWriteReviewPanel review={mechanicReview} />
                  <div className="flex gap-2">
                    <Button onClick={confirmMechanicSave} disabled={mechanicBusy}>
                      {mechanicBusy ? "Saving…" : "Confirm and save"}
                    </Button>
                    <Button variant="outline" onClick={clearMechanicReview} disabled={mechanicBusy}>
                      Back
                    </Button>
                  </div>
                </>
              )}
              {mechanicSaved && (
                <p className="rounded-md bg-accent/20 p-3 text-sm font-semibold">{mechanicSaved}</p>
              )}
              {mechanicProblem && (
                <p
                  role="alert"
                  className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
                >
                  {mechanicProblem}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
