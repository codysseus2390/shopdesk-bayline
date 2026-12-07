import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  BarChart3,
  Bot,
  CalendarClock,
  ClipboardList,
  ClipboardPenLine,
  LayoutDashboard,
  MessageCircle,
  Monitor,
  MoreHorizontal,
  Search,
  Settings,
  Sparkles,
  UserRound,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CedarLogo } from "@/components/cedar-logo";
import { DeploymentBadge } from "@/components/deployment-banner";
import { HankMessenger } from "@/components/hank-messenger";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useShopContext } from "@/components/access-gate";
import { usePermissions } from "@/components/use-permissions";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { PermissionKey } from "@/lib/permissions";

const NAV = [
  {
    to: "/hub",
    label: "Dashboard",
    icon: LayoutDashboard,
    needs: "view_dashboard",
    group: "primary",
  },
  {
    to: "/entry",
    label: "Enter today's numbers",
    icon: ClipboardPenLine,
    needs: "edit_dashboard_numbers",
    group: "primary",
  },
  { to: "/shop-ai", label: "Hank", icon: Bot, needs: "use_assistant", group: "primary" },
  { to: "/numbers", label: "Numbers", icon: BarChart3, needs: "view_dashboard", group: "primary" },
  {
    to: "/board",
    label: "Jobs & appointments",
    icon: CalendarClock,
    needs: undefined,
    group: "shop",
  },
  { to: "/tv", label: "TV mode", icon: Monitor, needs: undefined, group: "shop" },
  { to: "/account", label: "My account", icon: UserRound, needs: undefined, group: "system" },
  { to: "/settings", label: "Settings", icon: Settings, needs: undefined, group: "system" },
] as const satisfies readonly {
  to: string;
  label: string;
  icon: typeof Sparkles;
  needs: PermissionKey | undefined;
  group: "primary" | "shop" | "system";
}[];

const GROUP_LABELS: Record<string, string> = {
  primary: "",
  shop: "Shop",
  system: "System",
};

const NAV_INACTIVE =
  "group flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm text-sidebar-foreground/60 transition-[background-color,color,transform] duration-150 hover:bg-white/[0.06] hover:text-sidebar-foreground hover:translate-x-0.5";
const NAV_ACTIVE =
  "group flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm font-semibold bg-primary text-primary-foreground shadow-[0_0_12px_color-mix(in_oklch,var(--color-sidebar-primary)_25%,transparent)]";

function SidebarLink({ item, pending }: { item: (typeof NAV)[number]; pending: number }) {
  return (
    <Link
      to={item.to}
      className={item.to === "/entry" ? `${NAV_ACTIVE} h-auto min-h-11 py-2` : NAV_INACTIVE}
      activeProps={{
        className: item.to === "/entry" ? `${NAV_ACTIVE} h-auto min-h-11 py-2` : NAV_ACTIVE,
      }}
    >
      <item.icon className="size-5 shrink-0" />
      <span className={item.to === "/entry" ? "whitespace-normal leading-snug" : "truncate"}>
        {item.label}
      </span>
      {item.to === "/settings" && pending > 0 && (
        <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-foreground">
          {pending}
        </span>
      )}
    </Link>
  );
}

export function AppShell({
  title,
  subtitle,
  children,
  appearance = "default",
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  appearance?: "default" | "dashboard";
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: shopContext } = useShopContext();
  const { can, isLoading, error: permissionsError } = usePermissions();
  const canUseAssistant =
    !isLoading && !permissionsError && can("use_assistant") && can("view_customer_details");
  const pending = shopContext?.pendingCount ?? 0;
  const [search, setSearch] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const displayName = shopContext?.email?.split("@")[0] || "Shop user";

  // Until permissions load, show the full list rather than flashing an empty menu.
  const items = NAV.filter((item) =>
    item.to === "/shop-ai"
      ? canUseAssistant
      : item.to === "/entry"
        ? !isLoading && !permissionsError && can("edit_dashboard_numbers")
        : isLoading || !item.needs || can(item.needs),
  );
  const mobileTabs = [
    { to: "/hub", label: "Dashboard", icon: BarChart3 },
    { to: "/board", label: "Jobs", icon: ClipboardList },
    ...(items.some((item) => item.to === "/shop-ai")
      ? [{ to: "/shop-ai", label: "Hank", icon: MessageCircle }]
      : []),
  ] as const;
  const moreItems = items.filter(
    (item) => item.to !== "/hub" && item.to !== "/board" && item.to !== "/shop-ai",
  );
  const moreActive = !mobileTabs.some((item) => item.to === router.state.location.pathname);

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    await router.invalidate();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div
      className={`page-vignette min-h-screen overflow-x-clip ${appearance === "dashboard" ? "mobile-shopdesk-dark" : ""}`}
    >
      <div className="flex">
        <aside className="sidebar-surface relative hidden h-screen w-60 shrink-0 flex-col bg-sidebar text-sidebar-foreground md:flex">
          <div className="relative z-[2] flex h-full flex-col">
            <div className="px-3 pb-4 pt-5">
              <Link to="/hub" className="block" aria-label="Bayline Hub dashboard">
                <CedarLogo glow className="sidebar-brand-logo w-full object-contain" />
              </Link>
              <div className="mt-4 flex items-center justify-between gap-2 px-1">
                <p className="font-mono text-xs tracking-[0.16em] text-sidebar-foreground/40">
                  Bayline ShopDesk
                </p>
                <DeploymentBadge />
              </div>
            </div>

            <nav className="sidebar-nav flex-1 space-y-6 overflow-y-auto px-3 pb-4">
              {(() => {
                let lastGroup = "";
                return items
                  .filter((item) => item.to !== "/account" && item.to !== "/settings")
                  .map((item) => {
                    const showHeader = item.group !== lastGroup && GROUP_LABELS[item.group] !== "";
                    lastGroup = item.group;
                    return (
                      <span key={item.to} className="block">
                        {showHeader && (
                          <p className="mb-2 px-3 font-mono text-xs font-medium uppercase tracking-[0.16em] text-sidebar-foreground/40">
                            {GROUP_LABELS[item.group]}
                          </p>
                        )}
                        <span className="block">
                          <SidebarLink item={item} pending={pending} />
                        </span>
                      </span>
                    );
                  });
              })()}
            </nav>

            <div className="mt-auto border-t border-white/10 px-3 py-3">
              <p className="mb-2 px-3 font-mono text-xs font-medium uppercase tracking-[0.16em] text-sidebar-foreground/40">
                System
              </p>
              <div className="space-y-1">
                {items
                  .filter((item) => item.to === "/account" || item.to === "/settings")
                  .map((item) => (
                    <SidebarLink key={item.to} item={item} pending={pending} />
                  ))}
              </div>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header
            className="mobile-shell-header md:hidden"
            style={{ top: "var(--deployment-banner-height, 0px)" }}
          >
            <Link
              to="/hub"
              className="mobile-shell-brand"
              aria-label="Bayline ShopDesk dashboard"
            >
              <CedarLogo glow className="mobile-shell-logo" />
              <span className="mobile-shell-brand-name">ShopDesk</span>
            </Link>
            <div className="mobile-shell-actions">
              <NotificationBell />
              <Link to="/account" className="mobile-shell-account" aria-label="My account">
                {displayName.slice(0, 1).toUpperCase()}
              </Link>
            </div>
          </header>
          <header
            className="sticky top-0 z-30 hidden border-b border-border/80 bg-card/92 px-4 py-4 shadow-sm backdrop-blur-xl sm:px-6 md:flex md:items-center md:justify-between md:gap-4"
            style={{ top: "var(--deployment-banner-height, 0px)" }}
          >
            <div className="min-w-0">
              <h1
                className={
                  appearance === "dashboard"
                    ? "font-display text-[1.75rem] font-bold leading-tight tracking-tight text-foreground md:text-[2rem]"
                    : "font-display text-3xl font-bold leading-none text-foreground md:text-[1.75rem]"
                }
              >
                {appearance === "dashboard" ? "Bayline ShopDesk" : title}
              </h1>
              {appearance === "dashboard" ? (
                <div className="mt-1 hidden text-sm text-muted-foreground md:block">
                  A clearer day in the shop.
                </div>
              ) : (
                subtitle && (
                  <div className="mt-1 hidden text-sm text-muted-foreground md:block">
                    {subtitle}
                  </div>
                )
              )}
            </div>
            <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2 rounded-2xl border border-border/80 bg-card p-3 shadow-card md:mt-0 md:flex md:border-0 md:bg-transparent md:p-0 md:shadow-none">
              {appearance === "dashboard" && (
                <form
                  onSubmit={(e) => e.preventDefault()}
                  className="relative hidden min-w-0 flex-1 md:block md:max-w-[22rem] lg:max-w-[28rem]"
                >
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search jobs..."
                    aria-label="Search jobs"
                    className="h-10 rounded-full border-border/80 bg-card pl-10 pr-4 shadow-none"
                  />
                </form>
              )}
              {appearance === "dashboard" && (
                <span className="hidden items-center gap-2 text-sm font-semibold text-foreground lg:flex">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    {displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="max-w-24 truncate">{displayName}</span>
                </span>
              )}
              {canUseAssistant && <HankMessenger />}
              <NotificationBell />
              <ThemeToggle className="rounded-full" />
              <Button
                variant="outline"
                size="sm"
                onClick={signOut}
                className="col-span-full mt-1 justify-self-start rounded-xl md:col-auto md:mt-0"
              >
                Sign out
              </Button>
            </div>
          </header>
          <nav className="mobile-bottom-nav md:hidden" aria-label="Primary navigation">
            {mobileTabs.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="mobile-bottom-link"
                activeProps={{ className: "mobile-bottom-link is-active" }}
              >
                <item.icon aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            ))}
            <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
              <SheetTrigger asChild>
                <button
                  type="button"
                  className={`mobile-bottom-link ${moreOpen || moreActive ? "is-active" : ""}`}
                  aria-label="More navigation"
                >
                  <MoreHorizontal aria-hidden="true" />
                  <span>More</span>
                </button>
              </SheetTrigger>
              <SheetContent
                side="bottom"
                className="mobile-more-sheet max-h-[80dvh] overflow-y-auto rounded-t-3xl"
              >
                <SheetHeader className="mb-5 text-left">
                  <SheetTitle>More in ShopDesk</SheetTitle>
                  <SheetDescription>Shop records and settings</SheetDescription>
                </SheetHeader>
                <div className="mobile-more-links">
                  {moreItems.map((item) => (
                    <Link key={item.to} to={item.to} onClick={() => setMoreOpen(false)}>
                      <item.icon aria-hidden="true" />
                      <span>
                        {item.label}
                        {item.to === "/settings" && pending > 0 ? ` (${pending})` : ""}
                      </span>
                    </Link>
                  ))}
                </div>
                <div className="mobile-more-footer">
                  <ThemeToggle />
                  <button type="button" onClick={signOut}>
                    Sign out
                  </button>
                </div>
              </SheetContent>
            </Sheet>
          </nav>
          <main
            className={
              appearance === "dashboard"
                ? "mobile-shell-main dashboard-canvas mx-auto w-full max-w-[1600px] px-4 py-5 sm:px-6 lg:px-7"
                : "mobile-shell-main page-enter mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 lg:px-7"
            }
          >
            {appearance !== "dashboard" && (
              <h1 className="mb-5 text-2xl font-bold md:hidden">{title}</h1>
            )}
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
