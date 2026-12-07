export interface BoardFeedHealth {
  status: "healthy" | "degraded" | "error" | "disabled";
  lastSuccessAt: string | null;
  invalidCount: number;
  message: string | null;
  providerEventAt: string | null;
  providerReceivedAt?: string | null;
  lastReconciledAt?: string | null;
  deliveryCompleteness?: "unverified";
  unresolvedCount?: number;
}

export interface FeedValue<T> {
  rows: T[];
  invalidCount?: number;
  providerEventAt?: string | null;
  providerReceivedAt?: string | null;
  lastReconciledAt?: string | null;
  deliveryCompleteness?: "unverified";
  unresolvedCount?: number;
}

export interface FeedResult<T> {
  rows: T[] | null;
  health: BoardFeedHealth;
}

export interface FeedStore<T> {
  read: () => Promise<FeedResult<T> | null>;
  write: (value: FeedResult<T>) => Promise<void>;
}

/** A bounded, process-local fallback. Callers still authenticate before accessing it.
 * The browser also retains its last good response across serverless cold starts. */
export function createBoardFeedCache<T>(now = Date.now, ttlMs = 15_000) {
  const entries = new Map<
    string,
    {
      expires: number;
      result?: FeedResult<T> | undefined;
      pending?: Promise<FeedResult<T>> | undefined;
    }
  >();
  return async (
    key: string,
    load: (previous: T[]) => Promise<FeedValue<T> | null>,
    message: string,
    store?: FeedStore<T>,
  ): Promise<FeedResult<T>> => {
    let entry = entries.get(key);
    if (entry?.pending) return entry.pending;
    if (entry?.result && entry.expires > now()) return entry.result;
    if (!entry) {
      if (entries.size >= 64) entries.delete(entries.keys().next().value!);
      entry = { expires: 0 };
      entries.set(key, entry);
    }
    const current = entry;
    current.pending = (async () => {
      if (!current.result && store) {
        try {
          current.result = (await store.read()) ?? undefined;
        } catch {
          /* Live refresh can still succeed. */
        }
      }
      try {
        const refreshStartedAt = new Date(now()).toISOString();
        const value = await load(current.result?.rows ?? []);
        const invalidCount = value?.invalidCount ?? 0;
        const unresolvedCount = value?.unresolvedCount ?? 0;
        current.result = {
          rows: value?.rows ?? null,
          health: {
            status:
              value === null
                ? "disabled"
                : invalidCount || unresolvedCount
                  ? "degraded"
                  : "healthy",
            lastSuccessAt: value === null ? null : refreshStartedAt,
            invalidCount,
            message: invalidCount
              ? `${invalidCount} invalid Autoflow record(s) were isolated. Valid customers remain available.`
              : unresolvedCount
                ? `${unresolvedCount} Autoflow event(s) or visit(s) await timestamp/status verification.`
                : null,
            providerReceivedAt: value?.providerReceivedAt ?? null,
            lastReconciledAt: value?.lastReconciledAt ?? null,
            unresolvedCount,
            ...(value?.deliveryCompleteness
              ? { deliveryCompleteness: value.deliveryCompleteness }
              : {}),
            providerEventAt: value?.providerEventAt ?? null,
          },
        };
        if (value !== null && store) {
          try {
            await store.write(current.result);
          } catch {
            current.result.health.status = "degraded";
            current.result.health.message =
              "Live data loaded, but its recovery snapshot could not be saved.";
          }
        }
      } catch {
        const previous = current.result;
        current.result = {
          rows: previous?.rows ?? null,
          health: {
            ...previous?.health,
            status: "error",
            lastSuccessAt: previous?.health.lastSuccessAt ?? null,
            invalidCount: previous?.health.invalidCount ?? 0,
            providerEventAt: previous?.health.providerEventAt ?? null,
            message,
          },
        };
      }
      current.expires = now() + ttlMs;
      return current.result;
    })();
    try {
      return await current.pending;
    } finally {
      current.pending = undefined;
    }
  };
}
