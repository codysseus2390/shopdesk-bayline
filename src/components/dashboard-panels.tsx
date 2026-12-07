import { Link } from "@tanstack/react-router";
import { CircleUserRound, Link2, Monitor, Settings, Wrench } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProductivityFigure } from "@/components/productivity-figure";
import { TvMode } from "@/routes/_authenticated/tv";

type MechanicValue = number | null | undefined;
export type DashboardMechanics = {
  names: string[];
  previous_day: Record<string, MechanicValue>;
  week: Record<string, MechanicValue>;
  month: Record<string, MechanicValue>;
};

export function DashboardMiddleRow() {
  return <TvMode preview />;
}

const PRODUCTIVITY_COLUMNS =
  "grid grid-cols-[minmax(0,1.45fr)_repeat(3,minmax(3.75rem,0.8fr))] gap-x-3";

export function MechanicProductivityPanel({
  mechanics,
  targetFor = () => null,
}: {
  mechanics: DashboardMechanics;
  targetFor?: ((technician: string) => number | null) | undefined;
}) {
  return (
    <Card className="card-lift h-full min-w-0 rounded-xl border-border/70 bg-card shadow-card panel-glow-profit">
      <CardContent className="flex h-full min-h-[11.5rem] flex-col p-3.5 sm:p-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Wrench className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight sm:text-base">
              Mechanic productivity
            </p>
            <p className="text-sm text-muted-foreground">Production %</p>
          </div>
        </div>
        <div
          className={`${PRODUCTIVITY_COLUMNS} mt-3 border-b border-border pb-2 text-xs font-bold uppercase tracking-[0.14em] text-foreground/85 sm:text-sm`}
        >
          <span>Mechanic</span>
          <span className="text-right">Prev</span>
          <span className="text-right">Week</span>
          <span className="text-right">Month</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {mechanics.names.length === 0 && (
            <p className="py-4 text-base text-muted-foreground">
              No mechanic production recorded yet.
            </p>
          )}
          {mechanics.names.map((name) => {
            const target = targetFor(name);
            return (
              <div
                key={name}
                className={`${PRODUCTIVITY_COLUMNS} min-h-12 flex-1 items-center border-b border-border/50 text-base last:border-0 sm:text-lg`}
              >
                <span className="truncate font-semibold" title={name}>
                  {name}
                </span>
                <ProductivityFigure value={mechanics.previous_day[name] ?? null} target={target} />
                <ProductivityFigure value={mechanics.week[name] ?? null} target={target} />
                <ProductivityFigure
                  value={mechanics.month[name] ?? null}
                  target={target}
                  emphasis
                />
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export function SystemSettingsPanel() {
  const tiles = [
    {
      label: "Shop info",
      description: "Hours, address and contacts",
      icon: CircleUserRound,
      to: "/settings",
    },
    {
      label: "Integrations",
      description: "TireShop, accounting and more",
      icon: Link2,
      to: "/settings",
    },
    { label: "Display & devices", description: "TV mode and computers", icon: Monitor, to: "/tv" },
    {
      label: "Hank settings",
      description: "AI preferences and shortcuts",
      icon: Settings,
      to: "/settings",
    },
  ] as const;
  return (
    <Card className="min-w-0 rounded-2xl border-border/90 bg-card shadow-card panel-glow-steel">
      <CardHeader className="flex-row items-center justify-between gap-2 px-4 py-3">
        <CardTitle className="flex items-center gap-2 font-body text-base font-semibold">
          <Settings className="h-5 w-5 text-foreground" />
          System settings
        </CardTitle>
        <Link to="/settings" className="text-xs font-semibold text-primary hover:underline">
          Open settings
        </Link>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-2 px-4 pb-4">
        {tiles.map((tile) => {
          const Icon = tile.icon;
          return (
            <Link
              key={tile.label}
              to={tile.to}
              className="rounded-xl border border-border/70 bg-muted/35 p-3 transition-all duration-200 hover:border-primary/40 hover:bg-primary/5 hover:shadow-md hover:-translate-y-px"
            >
              <Icon className="mb-2 h-5 w-5 text-foreground" />
              <span className="block text-sm font-semibold">{tile.label}</span>
              <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                {tile.description}
              </span>
            </Link>
          );
        })}
      </CardContent>
    </Card>
  );
}
