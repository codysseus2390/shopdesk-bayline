import type { DeploymentEnvironmentMap } from "./deployment-target";
import targets from "./deployment-targets.json";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const boundedInteger = (value: string | undefined, max: number) =>
  Boolean(value && /^[1-9]\d*$/.test(value) && Number(value) <= max);

/** Separate test settings never authorize use of Production credentials. */
export function previewConfigurationProblems(env: DeploymentEnvironmentMap): string[] {
  const configured = Object.keys(env).some(
    (name) => name.startsWith("SHOPDESK_PREVIEW_") && env[name] && env[name] !== "false",
  );
  if (!configured) return [];
  const problems: string[] = [];
  if (
    env["VERCEL_ENV"] !== "preview" ||
    env["SUPABASE_URL"] !== `https://${targets.preview}.supabase.co` ||
    env["VITE_SUPABASE_URL"] !== `https://${targets.preview}.supabase.co` ||
    !env["SHOPDESK_PREVIEW_ALLOWED_BRANCH"]?.startsWith("codex/") ||
    env["VERCEL_GIT_COMMIT_REF"] !== env["SHOPDESK_PREVIEW_ALLOWED_BRANCH"] ||
    !/^[a-f0-9]{40}$/.test(env["SHOPDESK_PREVIEW_APPROVED_SHA"] ?? "") ||
    env["VERCEL_GIT_COMMIT_SHA"] !== env["SHOPDESK_PREVIEW_APPROVED_SHA"]
  )
    problems.push(
      "Preview test features require staging URLs and the explicitly approved Git branch/SHA.",
    );
  if (!uuid.test(env["SHOPDESK_PREVIEW_SHOP_ID"] ?? ""))
    problems.push("Preview test features require an approved staging shop UUID.");
  for (const feature of ["AI", "REPLAY"]) {
    const name = `SHOPDESK_PREVIEW_${feature}_ENABLED`;
    if (env[name] && !["true", "false"].includes(env[name]!))
      problems.push(`${name} must be true or false.`);
  }
  if (env["SHOPDESK_PREVIEW_OPENAI_API_KEY"] && env["SHOPDESK_PREVIEW_AI_ENABLED"] !== "true")
    problems.push("Preview AI credentials require explicit AI opt-in.");
  if (env["SHOPDESK_PREVIEW_REPLAY_KEY"] && env["SHOPDESK_PREVIEW_REPLAY_ENABLED"] !== "true")
    problems.push("Preview replay credentials require explicit replay opt-in.");
  if (env["SHOPDESK_PREVIEW_AI_ENABLED"] === "true") {
    const key = env["SHOPDESK_PREVIEW_OPENAI_API_KEY"] ?? "";
    const users = (env["SHOPDESK_PREVIEW_USER_IDS"] ?? "").split(",");
    if (key.length < 20 || key.length > 512 || /\s/.test(key))
      problems.push("Preview AI requires a separate valid test key.");
    if (users.length > 10 || users.some((id) => !uuid.test(id)))
      problems.push("Preview AI requires an approved test-user UUID allowlist (maximum ten).");
    if (!["gpt-5.6-luna", "gpt-6-luna"].includes(env["SHOPDESK_PREVIEW_AI_MODEL"] ?? ""))
      problems.push("Preview AI requires one approved low-cost model.");
    if (
      !boundedInteger(env["SHOPDESK_PREVIEW_AI_REQUEST_LIMIT"], 10) ||
      !boundedInteger(env["SHOPDESK_PREVIEW_AI_OUTPUT_TOKENS"], 2048)
    )
      problems.push("Preview AI requires request (1-10) and output-token (1-2048) limits.");
  }
  if (env["SHOPDESK_PREVIEW_REPLAY_ENABLED"] === "true") {
    if ((env["SHOPDESK_PREVIEW_REPLAY_KEY"] ?? "").length < 32)
      problems.push("Preview replay requires a separate signing key of at least 32 characters.");
    if (
      !/^[a-zA-Z0-9_-]{1,64}$/.test(env["SHOPDESK_PREVIEW_REPLAY_CAPTURE_ID"] ?? "") ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(env["SHOPDESK_PREVIEW_REPLAY_SOURCE_SHOP_ID"] ?? "") ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
        env["SHOPDESK_PREVIEW_REPLAY_SOURCE_SUBDOMAIN"] ?? "",
      )
    )
      problems.push(
        "Preview replay requires an approved capture ID and source shop/domain binding.",
      );
  }
  return problems;
}
