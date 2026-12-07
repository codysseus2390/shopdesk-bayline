import { defineConfig } from "vite";
import { loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { nitro } from "nitro/vite";
import { assertDeploymentTarget } from "./src/lib/deployment-target";

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  assertDeploymentTarget(env);

  return {
    define: {
      "import.meta.env.VITE_SHOPDESK_DEPLOYMENT_ENV": JSON.stringify(
        env["VERCEL_ENV"] ?? env["SHOPDESK_ENVIRONMENT"] ?? "development",
      ),
      "import.meta.env.VITE_SHOPDESK_GIT_REF": JSON.stringify(
        env["VERCEL_GIT_COMMIT_REF"] ?? "local",
      ),
      "import.meta.env.VITE_SHOPDESK_GIT_SHA": JSON.stringify(env["VERCEL_GIT_COMMIT_SHA"] ?? ""),
    },
    plugins: [
      tsconfigPaths(),
      tailwindcss(),
      tanstackStart({
        // Keep TanStack Start's server entry on src/server.ts (SSR error wrapper).
        server: { entry: "server" },
      }),
      // Required for Vercel / TanStack Start server builds after dropping
      // @lovable.dev/vite-tanstack-config (that package previously wired Nitro).
      nitro(),
      react(),
    ],
  };
});
