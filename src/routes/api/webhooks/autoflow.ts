import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/webhooks/autoflow")({
  server: { handlers: { POST: () => new Response("Not found", {status:404}) } },
});
