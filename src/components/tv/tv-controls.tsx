import { useId, useRef, useState } from "react";
import { MoreHorizontal, Pause, Play, SkipForward } from "lucide-react";

export function TvControls({
  paused,
  onTogglePause,
  onNext,
}: {
  paused: boolean;
  onTogglePause: () => void;
  onNext: () => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const pointerType = useRef("");

  return (
    <div
      className="tv-controls"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setOpen(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
          event.stopPropagation();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="tv-controls-trigger"
        aria-label={paused ? "TV controls — rotation paused" : "TV controls"}
        aria-expanded={open}
        aria-controls={panelId}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType;
        }}
        onClick={(event) =>
          setOpen((value) => (event.detail > 0 && pointerType.current === "mouse" ? true : !value))
        }
      >
        {paused ? (
          <Pause size={16} aria-hidden="true" />
        ) : (
          <MoreHorizontal size={18} aria-hidden="true" />
        )}
      </button>
      <div id={panelId} className="tv-controls-panel" hidden={!open}>
        <div className="tv-controls-options">
          <button type="button" aria-pressed={paused} onClick={onTogglePause}>
            {paused ? (
              <Play size={14} aria-hidden="true" />
            ) : (
              <Pause size={14} aria-hidden="true" />
            )}
            {paused ? "Resume" : "Pause"}
          </button>
          <button type="button" onClick={onNext}>
            <SkipForward size={14} aria-hidden="true" />
            Next screen
          </button>
        </div>
      </div>
    </div>
  );
}
