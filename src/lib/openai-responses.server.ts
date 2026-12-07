import { disabledProviderFetch } from "@/demo/offline";
import { assertDeploymentTarget } from "./deployment-target";

export type AiIdentity = { shopId: string; userId: string };
let requests = 0;

/** One transport for extraction and Hank; normal Production settings are unchanged. */
export async function requestOpenAiResponses(
  body: Record<string, unknown>,
  identity?: AiIdentity,
): Promise<Response> {
  const env = process.env;
  assertDeploymentTarget(env);
  let key = env["OPENAI_API_KEY"];
  let payload = body;
  if (env["VERCEL_ENV"] === "preview") {
    if (env["SHOPDESK_PREVIEW_AI_ENABLED"] !== "true")
      throw new Error("Preview AI is disabled until a test key and budget are approved.");
    if (
      identity?.shopId !== env["SHOPDESK_PREVIEW_SHOP_ID"] ||
      !env["SHOPDESK_PREVIEW_USER_IDS"]?.split(",").includes(identity?.userId ?? "")
    )
      throw new Error("Preview AI is limited to the approved test shop and users.");
    if (
      body["model"] !== env["SHOPDESK_PREVIEW_AI_MODEL"] ||
      (body["service_tier"] && body["service_tier"] !== "default") ||
      (body["reasoning"] &&
        !["none", "low", "medium"].includes(
          String((body["reasoning"] as { effort?: unknown }).effort),
        ))
    )
      throw new Error("Preview AI model, thinking or service tier exceeds the approved settings.");
    payload = { ...body, max_output_tokens: Number(env["SHOPDESK_PREVIEW_AI_OUTPUT_TOKENS"]) };
    if (Buffer.byteLength(JSON.stringify(payload)) > 1024 * 1024)
      throw new Error("Preview AI request exceeds the 1 MiB input limit.");
    // ponytail: per-process ceiling; provider project budget must cap all instances/restarts.
    if (requests >= Number(env["SHOPDESK_PREVIEW_AI_REQUEST_LIMIT"]))
      throw new Error("Preview AI request allowance is exhausted for this process.");
    requests++;
    key = env["SHOPDESK_PREVIEW_OPENAI_API_KEY"];
  }
  if (!key) throw new Error("AI is not configured for this app.");
  return disabledProviderFetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify(payload),
    ...(env["VERCEL_ENV"] === "preview"
      ? {
          redirect: "error" as const,
          cache: "no-store" as const,
          signal: AbortSignal.timeout(30_000),
        }
      : {}),
  });
}
