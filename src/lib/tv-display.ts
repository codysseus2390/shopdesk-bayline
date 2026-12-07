/**
 * Pure display rules for the TV boards. Missing numbers stay missing:
 * a goal bar, a trend chip, and a productivity color only appear when the
 * saved values can support them.
 */

export type WeekTrend = { direction: "up" | "down" | "flat"; percent: number };

/** Week versus the previous week. Hidden when either value is missing or the base is 0. */
export function weekTrend(current: number | null, previous: number | null): WeekTrend | null {
  if (current === null || previous === null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  const raw = ((current - previous) / Math.abs(previous)) * 100;
  const percent = Math.round(Math.abs(raw));
  const direction = percent === 0 ? "flat" : raw > 0 ? "up" : "down";
  return { direction, percent };
}

export type GoalProgress = { percent: number; width: number };

/**
 * Month-to-date progress against a saved goal. No saved goal, a non-positive
 * goal, or a missing actual hides the bar — a missing value is not 0%.
 */
export function goalProgress(actual: number | null, goal: number | null): GoalProgress | null {
  if (actual === null || goal === null) return null;
  if (!Number.isFinite(actual) || !Number.isFinite(goal) || goal <= 0) return null;
  const percent = Math.round((actual / goal) * 100);
  return { percent, width: Math.min(100, Math.max(0, percent)) };
}

export type ProductivityBand = "good" | "bad" | "missing";

/** Green at 50% and above, red below. A missing figure stays uncolored. */
export function productivityBand(value: number | null | undefined): ProductivityBand {
  if (value === null || value === undefined || !Number.isFinite(value)) return "missing";
  return value >= 50 ? "good" : "bad";
}

/** Compact shop-floor elapsed time: `3d 6h`, `1h 18m`, `46m`. */
export function humanizeDuration(totalSeconds: number): string {
  const seconds = Math.floor(totalSeconds);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

/** Check-in age for the TV cards. Missing and future times stay unlabeled. */
export function humanizeCheckin(iso: string | null, now: number): string {
  if (!iso) return "Not checked in";
  const seconds = Math.floor((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "Check-in time unavailable";
  return humanizeDuration(seconds);
}

export const TV_WEATHER_URL =
  "/demo-weather.json";

export const TV_WEATHER_REFRESH_MS = 15 * 60 * 1000;
export const TV_WEATHER_TIMEOUT_MS = 8_000;

export type WeatherIconName = "sun" | "sun-cloud" | "cloud" | "fog" | "rain" | "snow" | "storm";

export type TvWeather = {
  temp: number;
  code: number;
  high: number;
  low: number;
  label: string;
  icon: WeatherIconName;
};

const WEATHER_CODES: Record<number, { label: string; icon: WeatherIconName }> = {
  0: { label: "Clear", icon: "sun" },
  1: { label: "Mostly clear", icon: "sun" },
  2: { label: "Partly cloudy", icon: "sun-cloud" },
  3: { label: "Cloudy", icon: "cloud" },
  45: { label: "Fog", icon: "fog" },
  48: { label: "Icy fog", icon: "fog" },
  51: { label: "Drizzle", icon: "rain" },
  53: { label: "Drizzle", icon: "rain" },
  55: { label: "Heavy drizzle", icon: "rain" },
  56: { label: "Icy drizzle", icon: "rain" },
  57: { label: "Icy drizzle", icon: "rain" },
  61: { label: "Rain", icon: "rain" },
  63: { label: "Rain", icon: "rain" },
  65: { label: "Heavy rain", icon: "rain" },
  66: { label: "Icy rain", icon: "rain" },
  67: { label: "Icy rain", icon: "rain" },
  71: { label: "Snow", icon: "snow" },
  73: { label: "Snow", icon: "snow" },
  75: { label: "Heavy snow", icon: "snow" },
  77: { label: "Flurries", icon: "snow" },
  80: { label: "Showers", icon: "rain" },
  81: { label: "Showers", icon: "rain" },
  82: { label: "Downpour", icon: "rain" },
  85: { label: "Snow showers", icon: "snow" },
  86: { label: "Snow showers", icon: "snow" },
  95: { label: "Storms", icon: "storm" },
  96: { label: "Storms", icon: "storm" },
  99: { label: "Storms", icon: "storm" },
};

export function mapWeatherCode(code: number): { label: string; icon: WeatherIconName } {
  const known = WEATHER_CODES[code];
  if (known) return known;
  if (!Number.isFinite(code)) return { label: "Cloudy", icon: "cloud" };
  if (code <= 3) return WEATHER_CODES[2]!;
  if (code <= 48) return WEATHER_CODES[45]!;
  if (code <= 67) return WEATHER_CODES[61]!;
  if (code <= 86) return WEATHER_CODES[71]!;
  return WEATHER_CODES[95]!;
}

function numberAt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Reads an Open-Meteo forecast body. Any gap returns null so the widget stays hidden. */
export function readOpenMeteo(payload: unknown): TvWeather | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as { error?: unknown; current?: unknown; daily?: unknown };
  if (data.error) return null;
  if (!data.current || typeof data.current !== "object") return null;
  if (!data.daily || typeof data.daily !== "object") return null;
  const current = data.current as { temperature_2m?: unknown; weather_code?: unknown };
  const daily = data.daily as { temperature_2m_max?: unknown; temperature_2m_min?: unknown };
  const temp = numberAt(current.temperature_2m);
  const code = numberAt(current.weather_code);
  const highs = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : null;
  const lows = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : null;
  const high = highs ? numberAt(highs[0]) : null;
  const low = lows ? numberAt(lows[0]) : null;
  if (temp === null || code === null || high === null || low === null) return null;
  return { temp, code, high, low, ...mapWeatherCode(code) };
}

/** A timeout signal that still works when `AbortSignal.timeout` is missing. */
export function weatherTimeout(ms: number): { signal?: AbortSignal; cancel: () => void } {
  try {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      return { signal: AbortSignal.timeout(ms), cancel: () => undefined };
    }
  } catch {
    /* Older TV browsers throw instead of omitting the method. */
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return { signal: controller.signal, cancel: () => clearTimeout(timer) };
  } catch {
    return { cancel: () => undefined };
  }
}

/**
 * Browser forecast load. Network errors, timeouts, and bad payloads resolve to
 * null. Callers hide the widget; this function does not log.
 */
export async function loadTvWeather(
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<TvWeather | null> {
  try {
    const response = await fetchImpl(TV_WEATHER_URL, signal ? { signal } : {});
    if (!response.ok) return null;
    return readOpenMeteo(await response.json());
  } catch {
    return null;
  }
}
