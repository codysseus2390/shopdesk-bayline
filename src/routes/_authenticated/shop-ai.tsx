import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { AccessGate } from "@/components/access-gate";
import { usePermissions } from "@/components/use-permissions";
import { HankChat } from "@/components/shop-ai/hank-chat";

export const Route = createFileRoute("/_authenticated/shop-ai")({
  head: () => ({
    meta: [
      { title: "Hank — Bayline Hub" },
      {
        name: "description",
        content:
          "Ask Hank about automotive service, tires and shop operations from inside Bayline Hub.",
      },
      { property: "og:title", content: "Hank — Bayline Hub" },
      {
        property: "og:description",
        content: "Bayline shop assistant for service advisors and technicians.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <AccessGate>
      <ShopAiPage />
    </AccessGate>
  ),
});

function ShopAiPage() {
  const { can, isLoading, error: permissionsError } = usePermissions();
  return (
    <AppShell title="Hank" subtitle="Your shop assistant">
      {isLoading ? (
        <p role="status">Checking assistant access…</p>
      ) : !permissionsError && can("use_assistant") && can("view_customer_details") ? (
        <HankChat />
      ) : (
        <p>Hank requires assistant and private customer-detail access.</p>
      )}
    </AppShell>
  );
}
