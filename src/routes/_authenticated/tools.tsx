import { createFileRoute, redirect } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useRef } from "react";
import { usePermissions } from "@/components/use-permissions";
import { commitMetricWrite } from "@/lib/metric-write.functions";
import { MetricWriteReviewPanel, ClearableMetricInput } from "@/components/metric-write-review";
import { importMetricRows, type ImportMetricDraft } from "@/lib/import-metric-drafts";
import type { MetricWriteReview } from "@/lib/metric-write";
import { supabase } from "@/integrations/supabase/client";
import {
  prepareImportMetrics,
  extractImport,
  getImportFileUrl,
  listImports,
  registerImport,
  rejectImport,
  resetImportExtraction,
} from "@/lib/imports.functions";
import { IMPORT_EXTRACTION_LEASE_MINUTES } from "@/lib/import-extraction-limits";
import { acceptImportRecords } from "@/lib/records.functions";
import { AppShell } from "@/components/app-shell";
import { useShopContext } from "@/components/access-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { shopToday } from "@/lib/metrics-math";
import { NotificationComposer } from "@/components/notification-composer";
import { TvModeSettings } from "@/components/tv-mode-settings";
import { Link } from "@tanstack/react-router";

/** Uploads, TV mode, and the other shop tools now live in Settings. Old links keep working. */
export const Route = createFileRoute("/_authenticated/tools")({
  beforeLoad: () => {
    throw redirect({ to: "/settings", hash: "tools", replace: true });
  },
});

type ScopeValue = "daily" | "mtd" | "ytd" | "invoice" | "inventory" | "jobs" | "other";
type RecordKind = "inventory" | "jobs" | "appointments" | "customers";

type ExtractedRow = ImportMetricDraft;

async function sha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function ToolsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const shopContext = useShopContext();
  const shopId = shopContext.data?.shop?.id;
  const permissions = usePermissions();
  const privateAccess = permissions.can("view_customer_details") && permissions.can("access_tools");
  const canUpload = privateAccess && permissions.can("upload_imports");
  const canApprove = privateAccess && permissions.can("approve_imports");
  const queryClient = useQueryClient();

  const register = useServerFn(registerImport);
  const extract = useServerFn(extractImport);
  const prepare = useServerFn(prepareImportMetrics);
  const commit = useServerFn(commitMetricWrite);
  const acceptRecords = useServerFn(acceptImportRecords);
  const reject = useServerFn(rejectImport);
  const resetRead = useServerFn(resetImportExtraction);
  const signUrl = useServerFn(getImportFileUrl);
  const fetchImports = useServerFn(listImports);

  const imports = useQuery({
    queryKey: ["imports", shopId],
    queryFn: () => fetchImports(),
    enabled: privateAccess,
  });

  const [file, setFile] = useState<File | null>(null);
  const [scope, setScope] = useState<ScopeValue>("daily");
  const [periodStart, setPeriodStart] = useState(shopToday());
  const [periodEnd, setPeriodEnd] = useState(shopToday());
  const [capturedAt, setCapturedAt] = useState("");

  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(
    null,
  );

  const busyRef = useRef(false);
  const requestId = useRef(crypto.randomUUID());
  const [preview, setPreview] = useState<MetricWriteReview | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  // imports.extraction_revision of the reading on screen; approving after a later re-read fails with IX007.
  const [reviewRevision, setReviewRevision] = useState<number | null>(null);
  const [rows, setRows] = useState<ExtractedRow[]>([]);
  const [items, setItems] = useState<Record<string, string | number | null>[]>([]);
  const [recordKind, setRecordKind] = useState<RecordKind>("inventory");
  const [unreadable, setUnreadable] = useState<string[]>([]);

  function updateRows(next: ExtractedRow[]) {
    setRows(next);
    setPreview(null);
    requestId.current = crypto.randomUUID();
  }
  const itemColumns = Array.from(new Set(items.flatMap((item) => Object.keys(item)))).slice(0, 12);

  async function upload() {
    if (!file || !shopId || busyRef.current || !canUpload) return;
    busyRef.current = true;
    setBusy("upload");
    setStatus(null);
    try {
      const hash = await sha256(file);
      const folder = crypto.randomUUID();
      const path = `${shopId}/${folder}/${file.name.replace(/[^\w.-]+/g, "_")}`;
      const { error: upErr } = await supabase.storage.from("shop-uploads").upload(path, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });
      if (upErr) throw new Error(`The file could not be stored: ${upErr.message}`);

      const result = await register({
        data: {
          file_name: file.name,
          storage_path: path,
          mime_type: file.type || "application/octet-stream",
          file_hash: hash,
          file_size: file.size,
          report_scope: scope,
          period_start: periodStart || null,
          period_end: periodEnd || null,
          captured_at: capturedAt ? new Date(capturedAt).toISOString() : null,
        },
      });

      if (result.duplicate) {
        await supabase.storage.from("shop-uploads").remove([path]);
        setStatus({
          kind: "warn",
          text: `This exact file was already uploaded${result.existing?.uploaded_at ? ` on ${new Date(result.existing.uploaded_at).toLocaleString()}` : ""}. Nothing was added again.`,
        });
      } else {
        setStatus({
          kind: "ok",
          text: "File saved. Now read it and review the values before they count.",
        });
        setFile(null);
      }
      await queryClient.invalidateQueries({ queryKey: ["imports"] });
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Upload failed." });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function runExtract(importId: string) {
    if (busyRef.current || !canUpload) return;
    busyRef.current = true;
    setBusy(importId);
    setStatus(null);
    try {
      const result = await extract({ data: { importId } });
      await queryClient.invalidateQueries({ queryKey: ["imports"] });
      if (!result.ok) {
        // IX002: someone else holds the read lease; show when it ends in the viewer's own time zone.
        const until =
          "leaseExpiresAt" in result && result.leaseExpiresAt
            ? ` Their read ends by ${new Date(result.leaseExpiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
            : "";
        setStatus({ kind: "error", text: result.message + until });
        return;
      }
      openReview(importId, result.extraction as Record<string, unknown>, result.extractionRevision);
    } catch (err) {
      setStatus({
        kind: "error",
        text: err instanceof Error ? err.message : "Reading the file failed.",
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function openReview(
    importId: string,
    extraction: Record<string, unknown> | null,
    revision: number,
  ) {
    setPreview(null);
    requestId.current = crypto.randomUUID();
    setReviewId(importId);
    setReviewRevision(revision);
    const raw = (extraction?.["rows"] as Record<string, unknown>[] | undefined) ?? [];
    updateRows(
      raw.map((r) => ({
        business_date: String(r["business_date"] ?? ""),
        scope: (["daily", "mtd", "ytd"].includes(String(r["scope"]))
          ? String(r["scope"])
          : "") as ExtractedRow["scope"],
        sales: r["sales"] == null ? "" : String(r["sales"]),
        clear_fields: [],
        gross_profit:
          r["gross_profit"] === null || r["gross_profit"] === undefined
            ? ""
            : String(r["gross_profit"]),
        tires_sold:
          r["tires_sold"] === null || r["tires_sold"] === undefined ? "" : String(r["tires_sold"]),
        car_count:
          r["car_count"] === null || r["car_count"] === undefined ? "" : String(r["car_count"]),
        confidence: String(r["confidence"] ?? "unknown"),
      })),
    );
    setItems((extraction?.["items"] as Record<string, string | number | null>[] | undefined) ?? []);
    const suggested = String(extraction?.["record_kind"] ?? "");
    if (["inventory", "jobs", "appointments", "customers"].includes(suggested)) {
      setRecordKind(suggested as RecordKind);
    }
    setUnreadable((extraction?.["unreadable"] as string[] | undefined) ?? []);
  }

  async function reviewMetrics() {
    if (
      !reviewId ||
      reviewRevision === null ||
      busyRef.current ||
      !canApprove ||
      !permissions.can("edit_dashboard_numbers")
    )
      return;
    busyRef.current = true;
    setBusy(reviewId);
    setStatus(null);
    try {
      const result = await prepare({
        data: {
          importId: reviewId,
          requestId: requestId.current,
          rows: importMetricRows(rows),
          extractionRevision: reviewRevision,
        },
      });
      setPreview(result);
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Nothing was saved." });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }
  async function confirmMetrics() {
    if (!preview || busyRef.current) return;
    busyRef.current = true;
    setBusy(reviewId);
    setStatus(null);
    try {
      const result = await commit({ data: { previewId: preview.preview_id } });
      setStatus({ kind: result.ok ? "ok" : "warn", text: result.reply });
      if (result.ok) {
        setPreview(null);
        setReviewId(null);
      }
      if (result.conflict) {
        setPreview(null);
        requestId.current = crypto.randomUUID();
      }
      await queryClient.invalidateQueries();
    } catch (err) {
      setStatus({
        kind: "error",
        text:
          (err instanceof Error ? err.message : "The result is unknown.") +
          " Retry this same review to check its saved result.",
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function confirmRecords(kind: RecordKind) {
    if (
      !reviewId ||
      reviewRevision === null ||
      !items.length ||
      busyRef.current ||
      !canApprove ||
      !permissions.can("edit_records")
    )
      return;
    busyRef.current = true;
    setBusy(reviewId);
    setStatus(null);
    try {
      const result = await acceptRecords({
        data: {
          importId: reviewId,
          kind,
          snapshot_date: periodEnd || shopToday(),
          items,
          extractionRevision: reviewRevision,
        },
      });
      setStatus({
        kind: "ok",
        text: `${result.saved} record(s) saved as an imported snapshot${
          result.needsReview > 0 ? ` · ${result.needsReview} row(s) marked for a check` : ""
        }.`,
      });
      setReviewId(null);
      await queryClient.invalidateQueries();
    } catch (err) {
      setStatus({ kind: "error", text: err instanceof Error ? err.message : "Nothing was saved." });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  const denied = (
    <p className="text-sm text-muted-foreground">
      {permissions.isLoading
        ? "Checking access…"
        : "Private report uploads require Tools and customer-detail access."}
    </p>
  );
  if (!privateAccess) {
    return embedded ? (
      denied
    ) : (
      <AppShell title="Tools" subtitle="Shop tools">
        {denied}
      </AppShell>
    );
  }

  const content = (
    <div className="space-y-8">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/entry">Enter today's numbers</Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to="/numbers" hash="history">
            Review saved history
          </Link>
        </Button>
      </div>

      <Card className="relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary/60 to-secondary/40" />
        <CardHeader>
          <p className="eyebrow">Import</p>
          <CardTitle className="font-display text-xl">Upload a report or screenshot</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="file">File</Label>
              <Input
                id="file"
                type="file"
                accept="image/*,application/pdf,.csv,.xlsx,.xls"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="scope">What is in this file?</Label>
              <select
                id="scope"
                className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                value={scope}
                onChange={(e) => setScope(e.target.value as ScopeValue)}
              >
                <option value="daily">Daily totals</option>
                <option value="mtd">Month-to-date totals</option>
                <option value="ytd">Year-to-date totals</option>
                <option value="invoice">Invoice list</option>
                <option value="inventory">Inventory list</option>
                <option value="jobs">Jobs / appointments</option>
                <option value="other">Something else</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2 md:col-span-1">
              <div className="space-y-2">
                <Label htmlFor="ps">Covers from</Label>
                <Input
                  id="ps"
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pe">to</Label>
                <Input
                  id="pe"
                  type="date"
                  value={periodEnd}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="cap">
                Time the report was taken (leave blank if you do not know)
              </Label>
              <Input
                id="cap"
                type="datetime-local"
                value={capturedAt}
                onChange={(e) => setCapturedAt(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Left blank, this stays unknown — it is never guessed from the dates above.
              </p>
            </div>
          </div>

          <Button onClick={upload} disabled={!file || !shopId || !!busy || !canUpload}>
            {busy === "upload" ? "Uploading…" : "Upload file"}
          </Button>
          {status && (
            <p
              className={
                status.kind === "ok"
                  ? "rounded-md bg-accent/20 p-3 text-sm font-semibold"
                  : status.kind === "warn"
                    ? "rounded-md bg-muted p-3 text-sm"
                    : "rounded-md bg-destructive/10 p-3 text-sm text-destructive"
              }
            >
              {status.text}
            </p>
          )}
        </CardContent>
      </Card>

      {reviewId && (
        <Card className="relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-secondary/60 to-primary/40" />
          <CardHeader>
            <p className="eyebrow">Review</p>
            <CardTitle className="font-display text-xl">Before it counts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {unreadable.length > 0 && (
              <div className="rounded-md bg-muted p-3 text-sm">
                <p className="font-semibold">Flagged as unclear — check these against the file:</p>
                <ul className="list-disc pl-5">
                  {unreadable.map((u, i) => (
                    <li key={i}>{u}</li>
                  ))}
                </ul>
              </div>
            )}
            {rows.length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Blank fields keep their saved values. Use Clear stored value only when you intend
                  to erase a value.
                </p>
                {rows.map((row, i) => (
                  <div
                    key={i}
                    className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-3"
                  >
                    <div className="space-y-2">
                      <Label>Business date</Label>
                      <Input
                        type="date"
                        value={row.business_date}
                        disabled={!!busy}
                        onChange={(e) =>
                          updateRows(
                            rows.map((r, j) =>
                              i === j ? { ...r, business_date: e.target.value } : r,
                            ),
                          )
                        }
                      />
                      <select
                        className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                        value={row.scope}
                        disabled={!!busy}
                        onChange={(e) =>
                          updateRows(
                            rows.map((r, j) =>
                              i === j
                                ? { ...r, scope: e.target.value as ExtractedRow["scope"] }
                                : r,
                            ),
                          )
                        }
                      >
                        <option value="">Choose scope</option>
                        <option value="daily">Daily</option>
                        <option value="mtd">Month to date</option>
                        <option value="ytd">Year to date</option>
                      </select>
                      <Badge variant={row.confidence === "high" ? "default" : "secondary"}>
                        {row.confidence}
                      </Badge>
                    </div>
                    {(["sales", "gross_profit", "tires_sold", "car_count"] as const).map(
                      (field) => (
                        <ClearableMetricInput
                          key={field}
                          label={
                            {
                              sales: "Sales",
                              gross_profit: "Gross profit",
                              tires_sold: "Tires sold",
                              car_count: "Car count",
                            }[field]
                          }
                          value={row[field]}
                          clear={row.clear_fields.includes(field)}
                          disabled={!!busy}
                          onChange={(value) =>
                            updateRows(rows.map((r, j) => (i === j ? { ...r, [field]: value } : r)))
                          }
                          onClear={(clear) =>
                            updateRows(
                              rows.map((r, j) =>
                                i === j
                                  ? {
                                      ...r,
                                      clear_fields: clear
                                        ? [...r.clear_fields, field]
                                        : r.clear_fields.filter((f) => f !== field),
                                    }
                                  : r,
                              ),
                            )
                          }
                        />
                      ),
                    )}
                  </div>
                ))}
                {preview ? (
                  <div className="space-y-3">
                    <MetricWriteReviewPanel review={preview} />
                    <Button
                      onClick={confirmMetrics}
                      disabled={!!busy || !canApprove || !permissions.can("edit_dashboard_numbers")}
                    >
                      {busy ? "Saving…" : "Confirm saved review"}
                    </Button>
                  </div>
                ) : (
                  <Button
                    onClick={reviewMetrics}
                    disabled={!!busy || !canApprove || !permissions.can("edit_dashboard_numbers")}
                  >
                    {busy ? "Preparing review…" : "Review changes"}
                  </Button>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No metric rows were read from this file.
              </p>
            )}

            {items.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm font-semibold">
                  {items.length} detail row(s) read from this file — edit anything that is wrong
                  before saving
                </p>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="rk">These rows are</Label>
                    <select
                      id="rk"
                      className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                      value={recordKind}
                      onChange={(e) => setRecordKind(e.target.value as RecordKind)}
                    >
                      <option value="inventory">Inventory items</option>
                      <option value="jobs">Existing job records</option>
                      <option value="appointments">Existing appointment records</option>
                      <option value="customers">Customers &amp; vehicles</option>
                    </select>
                  </div>
                  <Button onClick={() => confirmRecords(recordKind)} disabled={busy === reviewId}>
                    {busy === reviewId ? "Saving…" : "Save these existing records"}
                  </Button>
                </div>
                <div className="max-h-96 overflow-auto rounded-md border border-border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted">
                      <tr>
                        {itemColumns.map((col) => (
                          <th key={col} className="table-head p-2 text-left">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item, i) => (
                        <tr key={i} className="border-t border-border">
                          {itemColumns.map((col) => (
                            <td key={col} className="p-1">
                              <Input
                                className="h-8 min-w-24 text-xs"
                                value={
                                  item[col] === null || item[col] === undefined
                                    ? ""
                                    : String(item[col])
                                }
                                onChange={(e) =>
                                  setItems(
                                    items.map((row, j) =>
                                      i === j
                                        ? {
                                            ...row,
                                            [col]: e.target.value === "" ? null : e.target.value,
                                          }
                                        : row,
                                    ),
                                  )
                                }
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">
                  Blanks and values like N/A stay empty — they are never saved as zero. Rows without
                  a TireShop record number are kept against this upload and marked for a check.
                  These save existing TireShop records into this app only. Nothing is booked or
                  created in TireShop.
                </p>
              </div>
            )}

            <Button
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                setReviewId(null);
                setPreview(null);
              }}
            >
              Close review
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <p className="eyebrow">Library</p>
          <CardTitle className="font-display text-xl">Uploaded files</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {imports.isLoading && <p className="text-muted-foreground">Loading…</p>}
          {imports.data?.length === 0 && (
            <p className="text-sm text-muted-foreground">No files uploaded yet.</p>
          )}
          {imports.data?.map((imp) => (
            <div
              key={imp.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3"
            >
              <div>
                <p className="font-semibold">{imp.file_name}</p>
                <p className="text-xs text-muted-foreground">
                  {imp.report_scope} · covers {imp.period_start ?? "?"} → {imp.period_end ?? "?"} ·
                  captured{" "}
                  {imp.captured_at
                    ? new Date(imp.captured_at).toLocaleString()
                    : "time not recorded"}{" "}
                  · uploaded {new Date(imp.uploaded_at).toLocaleString()} · {imp.status}
                  {imp.status === "accepted" && imp.reviewed_at
                    ? ` on ${new Date(imp.reviewed_at).toLocaleString()} — locked`
                    : ""}
                  {imp.status === "extracting"
                    ? ` · being read by AI (a read stops by itself after ${IMPORT_EXTRACTION_LEASE_MINUTES} minutes)`
                    : ""}
                  {imp.error_message ? ` · ${imp.error_message}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void openFile(imp.id)}>
                  View file
                </Button>
                {canUpload && imp.status !== "accepted" && imp.status !== "rejected" && (
                  <Button size="sm" onClick={() => runExtract(imp.id)} disabled={busy === imp.id}>
                    {busy === imp.id ? "Reading…" : "Read with AI"}
                  </Button>
                )}
                {canApprove && imp.status === "extracting" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={async () => {
                      if (busyRef.current) return;
                      busyRef.current = true;
                      setBusy(imp.id);
                      setStatus(null);
                      try {
                        const stopped = await resetRead({ data: { importId: imp.id } });
                        setStatus({
                          kind: "warn",
                          text:
                            stopped.status === "extracted"
                              ? `Reading ${imp.file_name} was stopped. Its earlier reading is still waiting for review.`
                              : `Reading ${imp.file_name} was stopped. It can be read again.`,
                        });
                      } catch (err) {
                        setStatus({
                          kind: "error",
                          text: err instanceof Error ? err.message : "The read was not stopped.",
                        });
                      }
                      await queryClient.invalidateQueries({ queryKey: ["imports"] });
                      busyRef.current = false;
                      setBusy(null);
                    }}
                  >
                    Stop reading
                  </Button>
                )}
                {imp.extraction && imp.status !== "accepted" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      openReview(
                        imp.id,
                        imp.extraction as Record<string, unknown>,
                        imp.extraction_revision,
                      )
                    }
                  >
                    Review
                  </Button>
                )}
                {imp.status !== "accepted" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!busy}
                    onClick={async () => {
                      if (busyRef.current) return;
                      busyRef.current = true;
                      setBusy(imp.id);
                      setStatus(null);
                      try {
                        await reject({ data: { importId: imp.id, reason: "Rejected by staff" } });
                        setStatus({
                          kind: "warn",
                          text: `${imp.file_name} was marked as rejected.`,
                        });
                      } catch (err) {
                        setStatus({
                          kind: "error",
                          text: err instanceof Error ? err.message : "The file was not rejected.",
                        });
                      }
                      await queryClient.invalidateQueries({ queryKey: ["imports"] });
                      busyRef.current = false;
                      setBusy(null);
                    }}
                  >
                    Reject
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
      <TvModeSettings
        canEdit={
          shopContext.data?.membership?.role === "owner" ||
          shopContext.data?.membership?.role === "manager"
        }
      />
      <NotificationComposer
        canSend={
          shopContext.data?.membership?.role === "owner" ||
          shopContext.data?.membership?.role === "manager"
        }
      />
    </div>
  );
  return embedded ? (
    content
  ) : (
    <AppShell
      title="Tools"
      subtitle="Every upload and report import lives here. Nothing counts until you confirm it."
    >
      {content}
    </AppShell>
  );

  async function openFile(importId: string) {
    try {
      const { url } = await signUrl({ data: { importId } });
      window.open(url, "_blank", "noopener");
    } catch (err) {
      setStatus({
        kind: "error",
        text: err instanceof Error ? err.message : "The file could not be opened.",
      });
    }
  }
}
