import { createFileRoute, redirect } from "@tanstack/react-router";

/** Uploads and report imports now live in Settings → Tools. Old links keep working. */
export const Route = createFileRoute("/_authenticated/imports")({
  beforeLoad: () => {
    throw redirect({ to: "/settings", hash: "tools", replace: true });
  },
});
