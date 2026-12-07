const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

/** Amber only when the last success is strictly older than 15 minutes. */
function syncStatusTone(lastSuccessAt: string | null, now: number): "gray" | "amber" {
  const parsed = lastSuccessAt === null ? Number.NaN : Date.parse(lastSuccessAt);
  if (!Number.isFinite(parsed) || now - parsed <= FIFTEEN_MINUTES_MS) return "gray";
  return "amber";
}

function syncDotClass(tone: "gray" | "amber"): string {
  switch (tone) {
    case "gray":
      return "bg-zinc-400";
    case "amber":
      return "bg-amber-500";
    default: {
      const exhaustive: never = tone;
      return exhaustive;
    }
  }
}

/** Quiet stand-in for a feed warning. The full notice stays on the tooltip and label. */
export function SyncStatusDot({
  message,
  lastSuccessAt,
  now,
}: {
  message: string;
  lastSuccessAt: string | null;
  now: number;
}) {
  const tone = syncStatusTone(lastSuccessAt, now);
  return (
    <span
      role="img"
      data-sync-status={tone}
      title={message}
      aria-label={message}
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${syncDotClass(tone)}`}
    />
  );
}
