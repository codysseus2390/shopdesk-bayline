import type { TvWeather } from "@/lib/tv-display";
import { WeatherGlyph } from "./tv-marks";

/** Presentational readout. A null forecast renders nothing — no error, no placeholder. */
export function TvWeatherReadout({ weather }: { weather: TvWeather | null }) {
  if (!weather) return null;
  return (
    <>
      <div className="tvx-weather" data-weather="ready">
        <div className="tvx-weather-icon">
          <WeatherGlyph name={weather.icon} />
        </div>
        <div className="tvx-weather-body">
          <div className="tvx-weather-temp">
            {Math.round(weather.temp)}
            <span>°</span>
          </div>
          <div className="tvx-weather-label">{weather.label}</div>
          <div className="tvx-weather-range">
            H {Math.round(weather.high)}° / L {Math.round(weather.low)}°
          </div>
        </div>
      </div>
      <div className="tvx-header-split" aria-hidden="true" />
    </>
  );
}

export function TvWeather() {
  return <TvWeatherReadout weather={{temp:66,code:2,high:71,low:52,label:"Sample forecast",icon:"sun-cloud"}} />;
}
