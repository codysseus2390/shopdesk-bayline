export type DeploymentEnvironment = "production" | "preview" | "development";
export type DeploymentEnvironmentMap = Record<string, string | undefined>;
const prohibited = /^(?:VITE_)?(?:SUPABASE|AUTOFLOW|OPENAI|ELEVENLABS|SHOPDESK_PREVIEW)_|^(?:DATABASE_URL|POSTGRES_URL|TIRE_SHOP_API_KEY)$/;
export function deploymentTargetProblems(env: DeploymentEnvironmentMap): string[] {
  return Object.entries(env).flatMap(([key, value]) =>
    prohibited.test(key) && value ? ["Remove " + key + ": this demo does not accept live credentials or URLs."] : [],
  );
}
export function assertDeploymentTarget(env: DeploymentEnvironmentMap): void {
  const problems=deploymentTargetProblems(env);
  if(problems.length) throw new Error(problems.join("\n"));
}
