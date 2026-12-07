import { useEffect, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Info,
  Loader2,
  LockKeyhole,
  RotateCcw,
  Settings2,
  Shield,
  TriangleAlert,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  getAutoflowIntegrationSettings,
  inspectAutoflowWorkOrder,
  saveAutoflowIntegrationSettings,
  testAutoflowConnection,
} from "@/lib/autoflow-settings.functions";
import {
  DEFAULT_AUTOFLOW_SETTINGS,
  inspectAutoflowWorkOrderSchema,
  type AutoflowIntegrationSettings,
  type AutoflowSettingsResponse,
  type AutoflowConnectionTest,
  type AutoflowWorkOrderDiagnostic,
  type AutoflowResourceDiagnostic,
} from "@/lib/autoflow-settings";

const queryKey = ["autoflow-integration-settings"];
const helper = "text-sm leading-relaxed text-foreground/75";
const selectClass =
  "min-h-11 w-full rounded-lg border border-input bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm";
const tireShopGuide =
  "https://autoflow.com/help-center/training/sms-training/tireshop-integration-training/digital-work-order-generation/";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function timeLabel(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Not recorded";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function AutoflowIntegrationSettings({
  canManage,
  onDirtyChange,
}: {
  canManage: boolean;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const load = useServerFn(getAutoflowIntegrationSettings);
  const query = useQuery({ queryKey, queryFn: () => load(), enabled: canManage });
  if (!canManage)
    return (
      <Notice icon={LockKeyhole}>
        AutoFlow settings are available to staff with permission to change app settings. Ask the
        shop owner if you need access.
      </Notice>
    );
  if (query.isPending)
    return (
      <div role="status" className="flex items-center gap-3 rounded-xl border bg-card p-8">
        <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" /> Loading AutoFlow
        settings…
      </div>
    );
  if (query.isError)
    return (
      <div className="space-y-3">
        <Notice error>{errorText(query.error, "AutoFlow settings could not be loaded.")}</Notice>
        <Button variant="outline" onClick={() => query.refetch()}>
          Try again
        </Button>
      </div>
    );
  return <SettingsEditor data={query.data} onDirtyChange={onDirtyChange} />;
}

function SettingsEditor({
  data,
  onDirtyChange,
}: {
  data: AutoflowSettingsResponse;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const save = useServerFn(saveAutoflowIntegrationSettings);
  const test = useServerFn(testAutoflowConnection);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<AutoflowIntegrationSettings | null>(null);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AutoflowConnectionTest | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const saveControlsRef = useRef<HTMLDivElement>(null);
  const form = draft ?? data.settings;
  const dirty = JSON.stringify(form) !== JSON.stringify(data.settings);
  const disabled = saving || !data.canEdit || !data.storageReady;
  const connection = data.connection;

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function set<K extends keyof AutoflowIntegrationSettings>(
    key: K,
    value: AutoflowIntegrationSettings[K],
  ) {
    setBaseRevision((revision) => revision ?? data.revision);
    setDraft((current) => ({ ...(current ?? data.settings), [key]: value }));
    setStatus(null);
  }
  function discard() {
    setDraft(null);
    setBaseRevision(null);
    setStatus(null);
  }
  async function submit() {
    if (disabled || !dirty) return;
    setSaving(true);
    setStatus(null);
    try {
      const saved = await save({
        data: { settings: form, expectedRevision: baseRevision ?? data.revision },
      });
      queryClient.setQueryData(queryKey, { ...data, ...saved });
      setDraft(null);
      setBaseRevision(null);
      setStatus({
        ok: true,
        text: "Changes saved. ShopDesk will use these settings on its next refresh.",
      });
      void queryClient.invalidateQueries({ queryKey: ["board"] });
    } catch (error) {
      setStatus({
        ok: false,
        text: errorText(error, "Changes could not be saved. Your edits are still here."),
      });
    } finally {
      setSaving(false);
    }
  }
  async function testConnection() {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      setTestResult(await test());
    } catch (error) {
      setTestError(errorText(error, "The connection could not be checked. Try again."));
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-5 p-5 sm:p-6">
          <div className="max-w-xl">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground/75">
              <Workflow aria-hidden="true" className="size-4" /> AutoFlow{" "}
              <ArrowRight aria-hidden="true" className="size-3.5" /> ShopDesk
            </div>
            <h2 className="font-display text-3xl font-semibold tracking-tight">
              Your shop, in sync.
            </h2>
            <p className={`mt-2 ${helper}`}>
              Choose how AutoFlow powers your job board, appointments, and staff details.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={testing || !connection.credentialsConfigured || !connection.shopBound}
            onClick={testConnection}
          >
            {testing ? (
              <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <Activity aria-hidden="true" />
            )}
            {testing ? "Checking connection…" : "Test connection"}
          </Button>
        </div>
        <div className="grid gap-3 border-t bg-muted/30 px-5 py-4 sm:grid-cols-3 sm:px-6">
          <ConnectionFact
            label="API credentials"
            ready={connection.credentialsConfigured}
            yes="Configured"
            no="Setup needed"
          />
          <ConnectionFact
            label="Shop connection"
            ready={connection.shopBound}
            yes="Matched to this shop"
            no="Shop not linked"
          />
          <ConnectionFact
            label="Workflow receiver"
            ready={connection.workflowReady}
            yes="Configured"
            no="Setup needed"
          />
        </div>
      </header>

      <div aria-live="polite" className="space-y-3">
        {testResult && (
          <Notice error={!testResult.ok} icon={testResult.ok ? CheckCircle2 : TriangleAlert}>
            <span className="font-semibold">
              {testResult.ok ? "Connection checked. " : "Connection needs attention. "}
            </span>
            {testResult.message}{" "}
            <span className="block pt-1 text-xs">
              Checked {timeLabel(testResult.checkedAt)}. This checks API access; it does not confirm
              every workflow event arrived.
            </span>
          </Notice>
        )}
        {testError && <Notice error>{testError}</Notice>}
      </div>
      {!data.storageReady && (
        <Notice icon={Info}>
          Your current integration keeps working. Saving preferences becomes available when the
          ShopDesk application update is completed.
        </Notice>
      )}
      {!data.canEdit && (
        <Notice icon={LockKeyhole}>
          You can review these settings. Permission to change app settings is required to save
          changes.
        </Notice>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.75fr)_minmax(280px,1fr)]">
        <form
          className="min-w-0 space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset
            disabled={disabled}
            className="min-w-0 space-y-6"
            onFocusCapture={(event) => {
              if (!dirty || !(event.target instanceof HTMLElement)) return;
              const controls = saveControlsRef.current?.getBoundingClientRect();
              const target = event.target.getBoundingClientRect();
              if (
                controls &&
                target.bottom > controls.top &&
                target.top < controls.bottom &&
                target.right > controls.left &&
                target.left < controls.right
              ) {
                event.target.scrollIntoView({ block: "center", behavior: "instant" });
              }
            }}
          >
            <legend className="sr-only">AutoFlow integration preferences</legend>
            <SettingsSection
              title="Workflow & service descriptions"
              icon={ClipboardList}
              description="Keep the job board aligned with the work happening in your shop."
            >
              <ToggleRow
                id="af-workflow"
                label="Show AutoFlow workflow"
                hint="Use received check-in, in-shop, ready, and closed statuses on the board and TV."
                checked={form.workflowEnabled}
                onChange={(v) => set("workflowEnabled", v)}
              />
              {!connection.workflowReady && (
                <InlineNote>
                  Workflow setup is incomplete. Saving this preference will not activate the
                  connection.
                </InlineNote>
              )}
              {!form.workflowEnabled && (
                <InlineNote>
                  AutoFlow visits will be hidden. This does not change your AutoFlow webhook
                  subscription.
                </InlineNote>
              )}
              <ToggleRow
                id="af-descriptions"
                label="Show service descriptions"
                hint="Use actual job and item descriptions from AutoFlow work orders."
                checked={form.serviceDescriptionsEnabled}
                disabled={!form.workflowEnabled}
                onChange={(v) => set("serviceDescriptionsEnabled", v)}
              />
              <div className="space-y-2 py-4">
                <Label htmlFor="af-description-source">Description source</Label>
                <select
                  id="af-description-source"
                  className={selectClass}
                  value={form.descriptionSource}
                  disabled={!form.workflowEnabled || !form.serviceDescriptionsEnabled}
                  aria-describedby="af-source-help"
                  onChange={(e) =>
                    set(
                      "descriptionSource",
                      e.target.value as AutoflowIntegrationSettings["descriptionSource"],
                    )
                  }
                >
                  <option value="repair_order_with_work_order_fallback">
                    Automatic (recommended)
                  </option>
                  <option value="repair_order">Repair order only</option>
                  <option value="work_order">Work order only</option>
                </select>
                <p id="af-source-help" className={helper}>
                  Automatic checks both documented sources. Visit reasons and F5 notes are kept
                  separate from job descriptions.
                </p>
              </div>
              <div className="space-y-2 border-t border-border py-4">
                <Label htmlFor="af-refresh">Refresh ShopDesk every</Label>
                <select
                  id="af-refresh"
                  className={selectClass}
                  value={form.refreshSeconds}
                  aria-describedby="af-refresh-help"
                  onChange={(e) =>
                    set(
                      "refreshSeconds",
                      Number(e.target.value) as AutoflowIntegrationSettings["refreshSeconds"],
                    )
                  }
                >
                  <option value={15}>15 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={60}>1 minute</option>
                  <option value={120}>2 minutes</option>
                </select>
                <p id="af-refresh-help" className={helper}>
                  Applies to open job boards and TV displays, including the dashboard preview.
                </p>
              </div>
            </SettingsSection>

            <SettingsSection
              title="Appointments"
              icon={CalendarClock}
              description="Set how much of the upcoming schedule ShopDesk brings into view."
            >
              <ToggleRow
                id="af-appointments"
                label="Show AutoFlow appointments"
                hint="Use AutoFlow’s appointment schedule in Jobs & appointments and today’s TV schedule."
                checked={form.appointmentsEnabled}
                onChange={(v) => set("appointmentsEnabled", v)}
              />
              {!connection.appointmentsReady && (
                <InlineNote>
                  Appointment access needs connection setup before this feed can load.
                </InlineNote>
              )}
              <div className="space-y-2 py-4">
                <Label htmlFor="af-horizon">Look ahead</Label>
                <select
                  id="af-horizon"
                  className={selectClass}
                  value={form.appointmentHorizonDays}
                  disabled={!form.appointmentsEnabled}
                  aria-describedby="af-horizon-help"
                  onChange={(e) =>
                    set(
                      "appointmentHorizonDays",
                      Number(
                        e.target.value,
                      ) as AutoflowIntegrationSettings["appointmentHorizonDays"],
                    )
                  }
                >
                  <option value={7}>Today + 7 days</option>
                  <option value={14}>Today + 14 days</option>
                  <option value={30}>Today + 30 days</option>
                </select>
                <p id="af-horizon-help" className={helper}>
                  The job board shows this date range. TV stays focused on today, using your shop’s
                  timezone.
                </p>
              </div>
              <ToggleRow
                id="af-reasons"
                label="Show appointment reasons"
                hint="Display the requested services supplied with an appointment."
                checked={form.showAppointmentReasons}
                disabled={!form.appointmentsEnabled}
                onChange={(v) => set("showAppointmentReasons", v)}
              />
            </SettingsSection>

            <SettingsSection
              title="What your team sees"
              icon={Shield}
              description="Choose the useful context that travels with an AutoFlow visit."
            >
              <ToggleRow
                id="af-waiting"
                label="Waiting or drop-off"
                hint="Show the customer’s recorded preference on the board and TV. Missing preferences stay unknown."
                checked={form.showWaitingStatus}
                onChange={(v) => set("showWaitingStatus", v)}
              />
              <ToggleRow
                id="af-technician"
                label="Saved technician labels"
                hint="Show technician names already attached to imported AutoFlow visits, when available."
                checked={form.showTechnician}
                onChange={(v) => set("showTechnician", v)}
              />
              <div className="flex items-center gap-2 border-t border-border pt-5 text-sm font-semibold">
                <LockKeyhole aria-hidden="true" className="size-4" /> Private staff details
              </div>
              <p className={`pb-2 pt-2 ${helper}`}>
                These details require customer-detail permission. They stay off shared TV displays.
              </p>
              <ToggleRow
                id="af-questionnaire"
                label="Customer questionnaire answers"
                hint="Include the questions and responses recorded on appointments."
                checked={form.showQuestionnaire}
                onChange={(v) => set("showQuestionnaire", v)}
              />
              <ToggleRow
                id="af-references"
                label="AutoFlow reference numbers"
                hint="Include customer, vehicle, appointment, and visit references for staff troubleshooting."
                checked={form.showCustomerReferences}
                onChange={(v) => set("showCustomerReferences", v)}
              />
              <ToggleRow
                id="af-inspection-links"
                label="Open inspection in AutoFlow"
                hint="Show verified staff links to the matching visit in AutoFlow, where supplied."
                checked={form.showInspectionLinks}
                onChange={(v) => set("showInspectionLinks", v)}
              />
            </SettingsSection>
          </fieldset>

          <div
            ref={saveControlsRef}
            className={`space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5 ${dirty ? "sticky bottom-20 z-10 md:bottom-4" : ""}`}
          >
            {status && (
              <div role={status.ok ? "status" : "alert"}>
                <Notice error={!status.ok} icon={status.ok ? CheckCircle2 : TriangleAlert}>
                  {status.text}
                </Notice>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold" role="status">
                  {saving
                    ? "Saving your preferences…"
                    : dirty
                      ? "You have unsaved changes"
                      : "Settings are up to date"}
                </p>
                <p className={`mt-1 ${helper}`}>
                  {data.updatedAt
                    ? `Last saved ${timeLabel(data.updatedAt)}`
                    : "Using ShopDesk’s recommended defaults."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={!dirty || saving}
                  onClick={discard}
                >
                  Discard
                </Button>
                <Button
                  type="submit"
                  className="min-h-11 bg-foreground text-background border-foreground hover:bg-foreground/90"
                  disabled={disabled || !dirty}
                >
                  {saving ? (
                    <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
                  ) : (
                    <Check aria-hidden="true" />
                  )}{" "}
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 h-auto px-0 text-foreground/75 hover:bg-transparent hover:text-foreground"
              disabled={disabled}
              onClick={() => {
                setBaseRevision((r) => r ?? data.revision);
                setDraft({ ...DEFAULT_AUTOFLOW_SETTINGS });
                setStatus(null);
              }}
            >
              <RotateCcw aria-hidden="true" /> Use recommended defaults
            </Button>
            {status && !status.ok && (
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={async () => {
                  await queryClient.invalidateQueries({ queryKey });
                  discard();
                }}
              >
                Discard edits &amp; reload
              </Button>
            )}
          </div>
        </form>

        <aside className="min-w-0 space-y-6" aria-label="Connection and setup help">
          <SettingsSection
            title="Connection essentials"
            icon={Settings2}
            description="Credentials are stored securely on the server."
          >
            <dl className="divide-y divide-border text-sm">
              <Fact
                label="AutoFlow shop"
                value={
                  connection.subdomain ? `${connection.subdomain}.autotext.me` : "Not configured"
                }
              />
              <Fact
                label="AutoFlow shop ID"
                value={connection.providerShopId ?? "Not configured"}
              />
              <Fact
                label="API key"
                value={connection.apiKeyConfigured ? "Stored securely" : "Missing"}
              />
              <Fact
                label="API password"
                value={connection.apiPasswordConfigured ? "Stored securely" : "Missing"}
              />
              <Fact
                label="Status update security"
                value={connection.webhookSecurityConfigured ? "Configured" : "Missing"}
              />
            </dl>
            <details className="border-t border-border py-4 text-sm">
              <summary className="min-h-11 cursor-pointer py-3 font-semibold focus-visible:outline-2 focus-visible:outline-ring">
                Connection setup guide
              </summary>
              <ol className={`mt-3 list-decimal space-y-3 pl-5 ${helper}`}>
                <li>Get your API key and password from AutoFlow’s Integration Setup.</li>
                <li>
                  Have your ShopDesk administrator securely connect those credentials and link the
                  two shop accounts.
                </li>
                <li>
                  Configure the Status Update webhook in AutoFlow using the ShopDesk receiver and
                  its separate security key.
                </li>
                <li>
                  Test the connection here, then check that a real visit update reaches your job
                  board.
                </li>
              </ol>
              <p className={`mt-3 ${helper}`}>Receiver path</p>
              <code className="mt-1 block break-all rounded-md bg-muted/60 p-2 text-xs">
                {connection.webhookPath}
              </code>
              <p className={`mt-3 ${helper}`}>
                Use your live ShopDesk address with this path. Keep API credentials and the webhook
                security key out of notes and messages.
              </p>
            </details>
          </SettingsSection>

          <SettingsSection
            title="Recent activity"
            icon={Activity}
            description="Recorded activity, separate from today’s connection test."
          >
            <dl className="divide-y divide-border text-sm">
              <Fact
                label="Workflow refreshed"
                value={timeLabel(data.health.workflowLastSuccessAt)}
              />
              <Fact
                label="Appointments refreshed"
                value={timeLabel(data.health.appointmentsLastSuccessAt)}
              />
              <Fact
                label="Workflow update received"
                value={timeLabel(data.health.lastWebhookReceivedAt)}
              />
            </dl>
            {data.healthError && <p className={`py-2 ${helper}`}>{data.healthError}</p>}
            <p className={`border-t border-border pt-4 ${helper}`}>
              A recent refresh does not prove every AutoFlow update arrived. Missing visits still
              need a check in AutoFlow.
            </p>
          </SettingsSection>

          <WorkOrderCheck
            canInspect={data.canInspectWorkOrders}
            configured={connection.credentialsConfigured && connection.shopBound}
          />

          <section
            className="rounded-xl border border-border bg-muted/40 p-5 sm:p-6"
            aria-labelledby="af-tireshop-title"
          >
            <h3 id="af-tireshop-title" className="font-display text-xl font-semibold">
              Missing TireShop descriptions?
            </h3>
            <p className={`mt-2 ${helper}`}>
              Checking a vehicle in does not guarantee its work-order lines reached AutoFlow.
            </p>
            <ol className="mt-5 space-y-4">
              {[
                ["Open the order", "In TireShop, go to Open Orders and select TS Inspect."],
                [
                  "Generate the work order",
                  "Choose Generate Work Order to send the job lines to AutoFlow.",
                ],
                [
                  "Update added work",
                  "Use Update after adding more items, then check the order here.",
                ],
              ].map(([title, hint], index) => (
                <li key={title} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-foreground/25 text-xs font-semibold">
                    {index + 1}
                  </span>
                  <div>
                    <p className="text-sm font-semibold">{title}</p>
                    <p className={`mt-1 ${helper}`}>{hint}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className={`mt-5 ${helper}`}>
              F5 visit notes follow a separate path. If AutoFlow has no job lines, ShopDesk leaves
              the description missing.
            </p>
            <a
              href={tireShopGuide}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
            >
              Open TireShop’s guide <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          </section>
        </aside>
      </div>
      <p className={`flex items-start gap-2 ${helper}`}>
        <Shield aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> These preferences change
        what ShopDesk reads and shows. Local board notes and status changes stay in ShopDesk.
      </p>
    </div>
  );
}

function WorkOrderCheck({ canInspect, configured }: { canInspect: boolean; configured: boolean }) {
  const inspect = useServerFn(inspectAutoflowWorkOrder);
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AutoflowWorkOrderDiagnostic | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function check(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    const parsed = inspectAutoflowWorkOrderSchema.safeParse({ repairOrderNumber: number });
    if (!parsed.success) {
      setError("Enter a valid work-order number from AutoFlow.");
      return;
    }
    setBusy(true);
    try {
      setResult(await inspect({ data: parsed.data }));
    } catch (problem) {
      setError(errorText(problem, "This order could not be checked. Try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsSection
      title="Check a work order"
      icon={ClipboardList}
      description="Find out whether AutoFlow has the job lines ShopDesk needs."
    >
      {!canInspect ? (
        <p className={helper}>
          Private customer-detail permission is required to check individual work orders.
        </p>
      ) : (
        <form onSubmit={check} className="space-y-3 pt-1">
          <Label htmlFor="af-order-number">Work-order number</Label>
          <Input
            id="af-order-number"
            value={number}
            maxLength={120}
            onChange={(e) => {
              setNumber(e.target.value);
              setError(null);
              setResult(null);
            }}
            placeholder="Enter the order number"
            disabled={busy || !configured}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "af-order-error" : "af-order-help"}
            className="min-h-11 text-base placeholder:text-foreground/70"
          />
          <p id="af-order-help" className={helper}>
            {configured
              ? "Checks available records without changing the order."
              : "Complete the API connection and shop link to run this check."}
          </p>
          <Button
            type="submit"
            variant="outline"
            className="min-h-11 w-full"
            disabled={busy || !configured}
          >
            {busy ? (
              <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <Activity aria-hidden="true" />
            )}{" "}
            {busy ? "Checking order…" : "Check work order"}
          </Button>
          {error && (
            <p id="af-order-error" role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          )}
        </form>
      )}
      {result && (
        <div role="status" className="mt-4 border-t border-border pt-4">
          <p className="break-all text-sm font-semibold">Work order {result.repairOrderNumber}</p>
          <dl className="mt-2 space-y-3 text-sm">
            <DiagnosticRow label="Visit identity" value={result.dvi} />
            <DiagnosticRow label="Repair-order jobs" value={result.repairOrder} />
            <DiagnosticRow label="Work-order items" value={result.workOrder} />
          </dl>
          <p className={`mt-3 ${helper}`}>
            {result.dvi.status === "mismatch"
              ? "This visit does not match the order. ShopDesk will not attach its details."
              : result.repairOrder.status === "available" || result.workOrder.status === "available"
                ? "Job data is available. ShopDesk still verifies visit identity before showing descriptions."
                : "No usable job lines were confirmed. Check Generate Work Order and Update in TireShop."}
          </p>
          <p className="mt-2 text-xs text-foreground/75">Checked {timeLabel(result.checkedAt)}</p>
        </div>
      )}
    </SettingsSection>
  );
}

function DiagnosticRow({ label, value }: { label: string; value: AutoflowResourceDiagnostic }) {
  const labels = {
    available: "Available",
    empty: "No job lines",
    unavailable: "Unavailable",
    invalid: "Unreadable response",
    mismatch: "Does not match",
  };
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
      <dt className="text-foreground/75">{label}</dt>
      <dd className="font-semibold">
        {labels[value.status]}
        {value.status === "available" && value.count !== null ? ` (${value.count})` : ""}
      </dd>
    </div>
  );
}

function SettingsSection({
  title,
  description,
  icon: Icon,
  children,
}: {
  title: string;
  description: string;
  icon: typeof Workflow;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card p-5 sm:p-6">
      <h3 className="flex items-center gap-2.5 font-display text-xl font-semibold">
        <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
        {title}
      </h3>
      <p className={`mt-2 ${helper}`}>{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-20 items-start justify-between gap-4 border-b border-border py-4 last:border-b-0">
      <div className="min-w-0">
        <Label htmlFor={id} className="cursor-pointer text-sm font-semibold leading-snug">
          {label}
        </Label>
        <p id={`${id}-help`} className={`mt-1 ${helper}`}>
          {hint}
        </p>
      </div>
      <Label
        htmlFor={id}
        className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
      >
        <Switch
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onChange}
          aria-describedby={`${id}-help`}
        />
      </Label>
    </div>
  );
}

function ConnectionFact({
  label,
  ready,
  yes,
  no,
}: {
  label: string;
  ready: boolean;
  yes: string;
  no: string;
}) {
  const Icon = ready ? CheckCircle2 : TriangleAlert;
  return (
    <div className="flex items-start gap-2.5">
      <Icon
        aria-hidden="true"
        className={`mt-0.5 size-4 shrink-0 ${ready ? "text-foreground/75" : "text-foreground"}`}
      />
      <div>
        <p className="text-xs text-foreground/75">{label}</p>
        <p className="mt-0.5 text-sm font-semibold">{ready ? yes : no}</p>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-3">
      <dt className="text-xs text-foreground/75">{label}</dt>
      <dd className="mt-1 break-words font-medium">{value}</dd>
    </div>
  );
}

function InlineNote({ children }: { children: ReactNode }) {
  return <p className={`border-b border-border py-3 ${helper}`}>{children}</p>;
}

function Notice({
  children,
  error = false,
  icon: Icon = Info,
}: {
  children: ReactNode;
  error?: boolean;
  icon?: typeof Info;
}) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-lg border p-4 text-sm leading-relaxed ${error ? "border-destructive/40 bg-destructive/5 text-foreground" : "border-border bg-muted/40 text-foreground"}`}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
