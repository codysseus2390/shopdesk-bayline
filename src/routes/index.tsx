import { createFileRoute, Link } from "@tanstack/react-router";
import { CedarLogo } from "@/components/cedar-logo";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Bayline Hub — portfolio demo" },
      {
        name: "description",
        content:
          "Explore the Bayline Auto Service staff hub for daily numbers and shop records.",
      },
      { property: "og:title", content: "Bayline Hub — portfolio demo" },
      {
        property: "og:description",
        content: "Sample hub for Bayline Auto Service.",
      },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background px-6 py-12 text-center">
      <div
        className="pointer-events-none absolute inset-0 opacity-50"
        style={{
          backgroundImage:
            "radial-gradient(920px 480px at 88% -12%, color-mix(in oklch, var(--color-primary) 12%, transparent), transparent 68%), radial-gradient(640px 380px at 6% 108%, color-mix(in oklch, var(--color-secondary) 10%, transparent), transparent 70%)",
        }}
        aria-hidden="true"
      />
      <div className="relative space-y-8">
        <CedarLogo className="mx-auto h-20 w-auto" />
        <div>
          <p className="eyebrow">Bayline Auto Service</p>
          <h1 className="mt-2 font-display text-4xl font-bold tracking-tight text-foreground">
            Bayline Hub
          </h1>
          <p className="mt-3 max-w-md text-muted-foreground">
            A portfolio demo for daily numbers and the service board. All sample records are fictional.
          </p>
        </div>
        <Button asChild size="lg" className="rounded-full px-8 shadow-sm">
          <Link to="/hub">Open the demo</Link>
        </Button>
        <p className="text-xs font-medium text-muted-foreground">A clearer day in the shop.</p>
      </div>
    </main>
  );
}
