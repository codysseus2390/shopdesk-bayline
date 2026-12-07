import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { AccessGate } from "@/components/access-gate";
import { TvBackground } from "@/components/tv/tv-background";
import { TvControls } from "@/components/tv/tv-controls";
import { TvHeader } from "@/components/tv/tv-header";
import { TvSvgDefs } from "@/components/tv/tv-marks";
import { TvNumbersScreen } from "@/components/tv/tv-numbers-screen";
import { TvShopScreen } from "@/components/tv/tv-shop-screen";
import { TvStatusBar } from "@/components/tv/tv-status-bar";
import { TvAnnouncementCard } from "@/components/tv/tv-announcement-card";
import { useDashboard } from "./hub";
import { useBoard } from "./board";
import { buildTvBoard, tvTime } from "@/lib/tv-board";
import { listDisplayNotifications } from "@/lib/notifications.functions";
import { getAdminConfig } from "@/lib/admin.functions";
import { TV_ROTATION_SECONDS_DEFAULT } from "@/lib/tv-settings";
import {
  tvFeedBlocksEmptyState,
  feedRefreshLabel,
  tvFeedNotice,
  tvRecordedCount,
} from "@/lib/board-feed-display";

/** Fallback screen duration, used until a shop saves its own (Settings -> Tools). */
export const SCREEN_SECONDS = TV_ROTATION_SECONDS_DEFAULT;

/** Which screen is showing after `elapsed` seconds: numbers, then shop, repeating. */
export function screenAt(
  elapsedSeconds: number,
  durationSeconds: number = SCREEN_SECONDS,
): "numbers" | "shop" {
  return Math.floor(elapsedSeconds / durationSeconds) % 2 === 0 ? "numbers" : "shop";
}

export const Route = createFileRoute("/_authenticated/tv")({
  head: () => ({
    meta: [
      { title: "TV mode — Bayline Hub" },
      {
        name: "description",
        content: "Staff-only shop command board: rotating shop numbers and today's job board.",
      },
      { property: "og:title", content: "TV mode — Bayline Hub" },
      { property: "og:description", content: "Full screen staff display." },
    ],
  }),
  component: () => (
    <AccessGate>
      <TvMode />
    </AccessGate>
  ),
});

export function TvMode({ preview = false }: { preview?: boolean }) {
  const dashboard = useDashboard();
  const board = useBoard();
  const fetchAnnouncements = useServerFn(listDisplayNotifications);
  const announcements = useQuery({
    queryKey: ["display-notifications"],
    queryFn: () => fetchAnnouncements(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });
  const fetchAdminConfig = useServerFn(getAdminConfig);
  const adminConfig = useQuery({
    queryKey: ["admin-config"],
    queryFn: () => fetchAdminConfig(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 30_000,
    refetchOnWindowFocus: "always",
  });
  const screenSeconds =
    adminConfig.data?.settings.tv_rotation_seconds ?? TV_ROTATION_SECONDS_DEFAULT;

  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (!paused) setElapsed((e) => e + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [paused]);

  const screen = screenAt(elapsed + (preview ? screenSeconds : 0), screenSeconds);

  const tvBoard = board.data ? buildTvBoard(board.data, now) : null;
  const workflowHealth = board.data?.feedHealth.workflow;
  const appointmentHealth = board.data?.feedHealth.appointments;
  const timezone = board.data?.timezone ?? "America/Chicago";
  const workflowUnavailable = Boolean(board.error) || tvFeedBlocksEmptyState(workflowHealth, now);
  const scheduleUnavailable =
    Boolean(board.error) || tvFeedBlocksEmptyState(appointmentHealth, now);
  const countFeeds = board.error ? [] : [workflowHealth, appointmentHealth];
  const workflowAlert =
    !board.error && workflowHealth ? tvFeedNotice("Workflow", workflowHealth, timezone, now) : null;
  // Appointment sync warnings stay off the TV. The board keeps the same notice on a status dot.
  const boardAlert = board.error
    ? "Board refresh failed. Showing the last available records; retrying automatically."
    : workflowAlert;
  const numbersStale = dashboard.dataUpdatedAt > 0 && now - dashboard.dataUpdatedAt >= 5 * 60_000;
  const alert =
    screen === "numbers" && (dashboard.error || numbersStale)
      ? "Shop numbers could not refresh. Showing the last available values."
      : boardAlert || null;
  const feedSummary = board.data
    ? `Last app refresh · Appointments: ${feedRefreshLabel(board.data.feedHealth.appointments, timezone)} · Workflow: ${feedRefreshLabel(board.data.feedHealth.workflow, timezone)}`
    : "Loading shop records…";

  const controls = (
    <TvControls
      paused={paused}
      onTogglePause={() => setPaused((value) => !value)}
      onNext={() => setElapsed((value) => (Math.floor(value / screenSeconds) + 1) * screenSeconds)}
    />
  );

  const display = (
    <div
      className={`tv-display dark relative flex flex-col overflow-hidden bg-background text-foreground ${preview ? "tv-preview-display" : "h-screen"}`}
      data-paused={paused}
    >
      <TvBackground />
      <TvSvgDefs />

      <div className="tvx-shell relative z-10">
        <TvHeader
          title={screen === "numbers" ? "Shop numbers" : "Today's shop"}
          timezone={board.data?.timezone}
          alert={alert}
          controls={preview ? undefined : controls}
        />

        <main className="tv-main flex min-h-0 flex-1 flex-col gap-4">
          {(announcements.data?.length ?? 0) > 0 && (
            <div className="tv-announcements flex shrink-0 gap-4">
              {(announcements.data ?? []).slice(0, 2).map((item) => (
                <TvAnnouncementCard key={item.id} item={item} />
              ))}
            </div>
          )}

          <div className="tv-screen-stage">
            <div
              className="tv-screen"
              data-active={screen === "numbers"}
              aria-hidden={screen !== "numbers"}
              inert={screen !== "numbers"}
            >
              <TvNumbersScreen dashboard={dashboard.data} />
            </div>
            <div
              className="tv-screen"
              data-active={screen === "shop"}
              aria-hidden={screen !== "shop"}
              inert={screen !== "shop"}
            >
              <TvShopScreen
                rows={tvBoard?.todaySchedule ?? []}
                appointmentsWithoutTime={board.data?.appointmentsWithoutTime ?? []}
                nextUp={tvBoard?.nextUp ?? []}
                done={tvBoard?.done ?? []}
                timezone={board.data?.timezone ?? "America/Chicago"}
                now={now}
                paused={paused || screen !== "shop"}
                workflowUnavailable={workflowUnavailable}
                scheduleUnavailable={scheduleUnavailable}
              />
            </div>
            <div key={screen} className="tv-transition-sweep" aria-hidden="true" />
          </div>
        </main>

        <TvStatusBar
          inShop={tvRecordedCount(tvBoard?.counts.inShop, countFeeds, now)}
          upcoming={tvRecordedCount(tvBoard?.counts.upcoming, countFeeds, now)}
          done={tvRecordedCount(tvBoard?.counts.done, board.error ? [] : [workflowHealth], now)}
          feedSummary={feedSummary}
          nextAppointment={
            tvBoard?.nextAppointment
              ? tvTime(
                  tvBoard.nextAppointment.appointment_at,
                  board.data?.timezone ?? "America/Chicago",
                )
              : null
          }
        />
      </div>
    </div>
  );

  return preview ? (
    <section className="tv-preview stagger-in" aria-label="TV preview">
      <div className="tv-preview-toolbar">
        <h2>
          <Monitor aria-hidden="true" /> TV preview
        </h2>
        {controls}
      </div>
      {display}
    </section>
  ) : (
    display
  );
}
