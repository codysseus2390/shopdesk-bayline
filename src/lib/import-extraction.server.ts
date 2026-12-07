// Server-only: completes an AI import read through the service-role client.
// The lease token is caller-visible, not a secret: start_import_extraction returns it to whoever started the run
// (after its view_customer_details and upload_imports checks, 0036:207-210).
// It only ties a completion to one open, unexpired run (0036 stores its hash), so a late or replaced read is refused.
// Forgery is blocked elsewhere: a user JWT can never call complete_import_extraction (0036 grants it to
// service_role only, rejects any request that carries a user identity, and checks p_actor started the run).
// Server-key rule: the admin client is loaded only with a dynamic import inside the handler path, following
// src/integrations/supabase/client.server.ts:65. No static import of it here, and no key value is read or logged.
import { z } from "zod";

import { ImportExtractionError } from "./import-extraction-limits";

type RpcClient = {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { code?: string | null; message: string; hint?: string | null } | null;
  }>;
};

const completeResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    status: z.literal("extracted"),
    extraction_revision: z.number().int().positive(),
  }),
  z.object({ ok: z.literal(true), status: z.enum(["extracted", "failed"]) }).strict(),
  z.object({
    ok: z.literal(false),
    expired: z.literal(true),
    status: z.enum(["extracted", "failed"]),
  }),
]);
export type CompleteImportExtractionResult = z.infer<typeof completeResultSchema>;

export type ImportExtractionLease = { run_id: string; lease_token: string };

/**
 * Record the outcome of one AI read.
 * `actor` must be the verified session user (context.userId), never a value from the request body.
 * Pass the extraction for a successful read, or null for a failure report. There is no error text argument:
 * complete_import_extraction stores the fixed "Reading failed. Read the file again." itself (0036 step 6).
 */
export async function completeImportExtraction(input: {
  importId: string;
  lease: ImportExtractionLease;
  actor: string;
  extraction: unknown;
}): Promise<CompleteImportExtractionResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const client = supabaseAdmin as unknown as RpcClient;
  const { data, error } = await client.rpc("complete_import_extraction", {
    p_import_id: input.importId,
    p_run_id: input.lease.run_id,
    p_lease_token: input.lease.lease_token,
    p_actor: input.actor,
    p_extraction: input.extraction ?? null,
  });
  if (error) throw new ImportExtractionError(error);
  const parsed = completeResultSchema.safeParse(data);
  if (!parsed.success) throw new Error("The read result could not be verified.");
  return parsed.data;
}
