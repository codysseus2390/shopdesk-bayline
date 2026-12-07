/**
 * Shared limits for AI-read import extractions. Safe for client and server bundles.
 * The database enforces the same limits in shopdesk_private.valid_import_extraction
 * (drizzle/migrations/0036_import_extraction_trust_boundary.sql); keep both in sync.
 */
export const IMPORT_EXTRACTION_LIMITS = {
  /** Serialized JSON size of the whole extraction, in bytes (UTF-8). */
  maxBytes: 524_288,
  maxRows: 500,
  maxItems: 500,
  maxItemKeys: 40,
  maxItemKeyLength: 64,
  maxItemString: 1_000,
  maxUnreadable: 100,
  maxUnreadableLength: 500,
  maxNotes: 500,
  maxDateText: 64,
  maxMetricAmount: 9_999_999_999.99,
  maxCount: 2_147_483_647,
} as const;

/**
 * Lease length for one AI read. Single TS source of truth; it must equal
 * shopdesk_private.import_extraction_lease_interval() in 0036 (15 minutes).
 * It has to stay longer than the longest server function run (Vercel: 300s default, 800s max).
 */
export const IMPORT_EXTRACTION_LEASE_MINUTES = 15;

// `code` is unknown on purpose: a client other than PostgREST can hand back a number, an array or free text.
type DbError = { code?: unknown; message?: string | null; hint?: string | null } | null;

// A format check alone would still pass customer text such as a five-letter name.
// Only known import states and explicitly reviewed database diagnostics may cross the boundary.
const SAFE_IMPORT_SQLSTATES = new Set([
  "IX001",
  "IX002",
  "IX003",
  "IX004",
  "IX005",
  "IX006",
  "IX007",
  "42501",
  "P0002",
  "P0001",
  "23505",
  "22P02",
  "42P01",
  "XX000",
]);

/** Known SQLSTATE, or "unknown". Numeric codes such as 42501 use the same allowlist. */
export function importSqlState(raw: unknown): string {
  const text =
    typeof raw === "string"
      ? raw
      : typeof raw === "number" && Number.isInteger(raw)
        ? String(raw)
        : "";
  return SAFE_IMPORT_SQLSTATES.has(text) ? text : "unknown";
}

/** Plain-language text for the import-extraction SQLSTATEs raised by 0036 (IX007: stale approval). */
export function importExtractionErrorMessage(error: DbError): string {
  switch (importSqlState(error?.code)) {
    case "42501":
      return "You don't have permission to read this import.";
    case "IX001":
      return "This import is locked or not being read. Refresh the list.";
    case "IX002":
      return "Someone is already reading this import. Try again when their read ends, or ask an approver to stop it.";
    case "IX003":
      return "The import changed while it was being read (it was stopped, rejected or read again). Nothing was saved.";
    case "IX004":
      return "The AI reading didn't pass the import checks. Nothing was saved.";
    case "IX005":
      return "Only the person who uploaded this file or an approver can read it again.";
    case "IX006":
      return "The read request was incomplete. Nothing was saved.";
    case "IX007":
      return "The import was read again after this review. Review it again.";
    case "P0002":
      return "The import could not be found.";
    default:
      // Unknown codes get fixed text: a raw database message is never passed through to the reader.
      return "The import could not be read.";
  }
}

/** ISO expiry carried in the IX002 HINT (`lease_expires_at=...Z`), or null. Formatting is left to the browser. */
export function leaseExpiryFromHint(hint: string | null | undefined): string | null {
  // Match the UTC format emitted by 0036, not Date.parse's permissive legacy date syntax.
  // Legacy syntax accepts parenthesized free text, which must never be echoed to the client.
  const value = /(?:^|\s)lease_expires_at=(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)(?=\s|$)/.exec(
    hint ?? "",
  )?.[1];
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
}

/** Error carrying the database SQLSTATE so callers can branch on it. */
export class ImportExtractionError extends Error {
  readonly code: string;
  readonly leaseExpiresAt: string | null;
  constructor(error: DbError) {
    super(importExtractionErrorMessage(error));
    this.name = "ImportExtractionError";
    this.code = importSqlState(error?.code);
    this.leaseExpiresAt = this.code === "IX002" ? leaseExpiryFromHint(error?.hint) : null;
  }
}
