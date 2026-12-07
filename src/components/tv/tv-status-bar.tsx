import { Glyph } from "./tv-marks";

export function TvStatusBar({
  inShop,
  upcoming,
  done,
  nextAppointment,
  feedSummary,
}: {
  inShop: number | null;
  upcoming: number | null;
  done: number | null;
  nextAppointment: string | null;
  feedSummary: string;
}) {
  const figure = (count: number | null) => (count === null ? "—" : String(count));
  return (
    <footer className="tvx-footer">
      <div className="tvx-status shop">
        <div className="tvx-s-icon">
          <Glyph name="shop" tone="orange" />
        </div>
        <div className="tvx-s-body">
          <div className="tvx-s-num">{figure(inShop)}</div>
          <div className="tvx-s-label">In Shop</div>
          <div className="tvx-s-hint">Vehicles being serviced</div>
        </div>
      </div>
      <div className="tvx-status up">
        <div className="tvx-s-icon">
          <Glyph name="upcoming" tone="steel" />
        </div>
        <div className="tvx-s-body">
          <div className="tvx-s-num">{figure(upcoming)}</div>
          <div className="tvx-s-label">Upcoming</div>
          <div className="tvx-s-hint">Next in line</div>
        </div>
      </div>
      <div className="tvx-status done">
        <div className="tvx-s-icon">
          <Glyph name="done" tone="green" />
        </div>
        <div className="tvx-s-body">
          <div className="tvx-s-num">{figure(done)}</div>
          <div className="tvx-s-label">Done</div>
          <div className="tvx-s-hint">Awaiting pickup</div>
        </div>
      </div>
      <div className="tvx-meta-foot">
        <div className="tvx-tagline-foot">
          {nextAppointment
            ? `Next appointment · ${nextAppointment}`
            : "Tires · Brakes · Oil changes · Repairs"}
        </div>
        <div className="tvx-refresh">{feedSummary}</div>
      </div>
    </footer>
  );
}
