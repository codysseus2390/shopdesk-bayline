export interface DeploymentInfo {
  environment: "production" | "preview" | "development";
  branch: string;
  sha: string;
}

export function deploymentInfoFromEnv(env: Record<string, string | undefined>): DeploymentInfo {
  const rawEnvironment = env["VITE_SHOPDESK_DEPLOYMENT_ENV"];
  const environment =
    rawEnvironment === "production" || rawEnvironment === "preview"
      ? rawEnvironment
      : "development";
  return {
    environment,
    branch: env["VITE_SHOPDESK_GIT_REF"]?.trim() || "unknown branch",
    sha: env["VITE_SHOPDESK_GIT_SHA"]?.trim() || "unknown SHA",
  };
}

export const deploymentInfo = deploymentInfoFromEnv(import.meta.env);
