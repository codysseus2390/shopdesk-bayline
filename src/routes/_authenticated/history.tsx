import { createFileRoute, redirect } from "@tanstack/react-router";

/** History now lives on the Numbers page. Old links keep working. */
export const Route = createFileRoute("/_authenticated/history")({
  beforeLoad: () => {
    throw redirect({ to: "/numbers", hash: "history", replace: true });
  },
});
