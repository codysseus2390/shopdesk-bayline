import { CedarLogo } from "@/components/cedar-logo";
import type { ReactNode } from "react";
import type { TvWeather as TvWeatherSnapshot } from "@/lib/tv-display";
import { TvClock } from "./tv-clock";
import { TvWeather, TvWeatherReadout } from "./tv-weather";

/**
 * Full-bleed top bar: logo, screen title, then live weather beside the clock.
 */
export function TvHeader({
  title,
  timezone,
  alert,
  controls,
  weather,
}: {
  title: string;
  timezone?: string | undefined;
  /** Shown only when something is actually wrong — kept small and out of the way. */
  alert?: string | null;
  controls?: ReactNode;
  /** Omit to load the live forecast. Pass null to keep the widget hidden. */
  weather?: TvWeatherSnapshot | null;
}) {
  const numbers = title === "Shop numbers";
  return (
    <header className="tvx-header" data-screen={numbers ? "numbers" : "shop"}>
      <div className="tvx-brand">
        <div className="tvx-logo-block">
          <CedarLogo glow className="tvx-logo" />
          {!numbers && <p className="tvx-logo-tag">Trusted care keeps you rolling</p>}
        </div>
        <div className="tvx-brand-divider" aria-hidden="true" />
      </div>
      <div className="tvx-heading">
        <h1>
          {numbers ? (
            <>
              <span className="shop">Shop</span> <span className="accent">numbers</span>
            </>
          ) : (
            <>
              <span className="shop">Today's</span> <span className="accent">shop</span>
            </>
          )}
        </h1>
        {!numbers && <p className="tvx-tagline">Vehicles · People · Further together</p>}
        {alert && <p className="tvx-alert">{alert}</p>}
      </div>
      <div className="tvx-header-right">
        {weather === undefined ? <TvWeather /> : <TvWeatherReadout weather={weather} />}
        <TvClock timezone={timezone} />
        {controls}
      </div>
    </header>
  );
}
