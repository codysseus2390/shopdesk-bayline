import type { BoardFeedHealth } from "./board-feed-cache";

export function feedRefreshLabel(health: BoardFeedHealth, timezone: string): string {
  if (health.status === "disabled") return "imported records";
  if (!health.lastSuccessAt || !Number.isFinite(Date.parse(health.lastSuccessAt)))
    return "no successful refresh yet";
  return new Date(health.lastSuccessAt).toLocaleString("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Empty TV columns stay in their normal empty state when a feed has loaded
 * recently without a fetch error. Unverified delivery completeness is not,
 * by itself, a broken column. A missing feed, a fetch error, or a stale
 * success still keeps the retry warning.
 */
export function tvFeedBlocksEmptyState(health: BoardFeedHealth | undefined, now: number): boolean {
  if (!health || health.status === "error") return true;
  if (health.status === "disabled") return false;
  if (!health.lastSuccessAt || !Number.isFinite(Date.parse(health.lastSuccessAt))) return true;
  return now - Date.parse(health.lastSuccessAt) >= 5 * 60_000;
}

export function feedNeedsAttention(health: BoardFeedHealth, now: number): boolean {
  if (health.status === "disabled") return false;
  return (
    health.deliveryCompleteness === "unverified" ||
    health.status !== "healthy" ||
    !health.lastSuccessAt ||
    !Number.isFinite(Date.parse(health.lastSuccessAt)) ||
    now - Date.parse(health.lastSuccessAt) >= 5 * 60_000
  );
}

/** Count the displayed records; an incomplete or unavailable feed cannot confirm zero. */
export function tvRecordedCount(
  count: number | undefined,
  feeds: (BoardFeedHealth | undefined)[],
  now: number,
): number | null {
  if (count === undefined) return null;
  if (count > 0) return count;
  return feeds.length > 0 && feeds.every((health) => health && !feedNeedsAttention(health, now))
    ? 0
    : null;
}

export function feedNotice(
  label: string,
  health: BoardFeedHealth,
  timezone: string,
  now: number,
  detailed = true,
): string | null {
  if (!feedNeedsAttention(health, now)) return null;
  const problem =
    health.status === "error"
      ? "refresh failed"
      : health.status === "degraded"
        ? "needs attention"
        : health.deliveryCompleteness === "unverified"
          ? "delivery completeness unverified"
          : "may be stale";
  if (!detailed) return `${label} ${problem}.`;
  const lastRefresh = feedRefreshLabel(health, timezone);
  const retained =
    health.status === "error" && health.lastSuccessAt ? "Showing the last available records. " : "";
  const delivery =
    health.deliveryCompleteness === "unverified"
      ? ` Provider delivery completeness is unverified. Last provider event: ${health.providerEventAt ? feedRefreshLabel({ ...health, lastSuccessAt: health.providerEventAt }, timezone) : "unknown"}. Last received event: ${health.providerReceivedAt ? feedRefreshLabel({ ...health, lastSuccessAt: health.providerReceivedAt }, timezone) : "unknown"}. Last authoritative reconciliation: ${health.lastReconciledAt ? feedRefreshLabel({ ...health, lastSuccessAt: health.lastReconciledAt }, timezone) : "none"}.`
      : "";
  return `${label} ${problem}. ${retained}${health.message ? `${health.message} ` : ""}Last successful application refresh: ${lastRefresh}.${delivery}`;
}

/** TV headers show refresh problems; delivery uncertainty stays in board health/details. */
export function tvFeedNotice(
  label: string,
  health: BoardFeedHealth,
  timezone: string,
  now: number,
): string | null {
  const refreshHealth = { ...health };
  delete refreshHealth.deliveryCompleteness;
  return feedNotice(label, refreshHealth, timezone, now, false);
}
