import type { ReactNode } from "react";
import type { WeatherIconName } from "@/lib/tv-display";

/** Shared duotone strokes. One copy lives on the TV shell so both screens can use it. */
export function TvSvgDefs() {
  return (
    <svg className="tvx-defs" width="0" height="0" aria-hidden="true">
      <defs>
        <linearGradient id="tv-wm-g" x1="18%" y1="8%" x2="86%" y2="92%">
          <stop offset="0%" stopColor="#b6ffe0" />
          <stop offset="45%" stopColor="#3ee89a" />
          <stop offset="100%" stopColor="#0f6b46" />
        </linearGradient>
        <linearGradient id="tv-wm-o" x1="18%" y1="8%" x2="86%" y2="92%">
          <stop offset="0%" stopColor="#ffe0b8" />
          <stop offset="45%" stopColor="#ff8a2a" />
          <stop offset="100%" stopColor="#b34a0c" />
        </linearGradient>
        <linearGradient id="tv-icon-g" x1="15%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stopColor="#c8ffe8" />
          <stop offset="45%" stopColor="#3ee89a" />
          <stop offset="100%" stopColor="#148456" />
        </linearGradient>
        <linearGradient id="tv-icon-o" x1="15%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stopColor="#ffe6c2" />
          <stop offset="45%" stopColor="#ff8a2a" />
          <stop offset="100%" stopColor="#c45a10" />
        </linearGradient>
        <linearGradient id="tv-icon-n" x1="15%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stopColor="#f3f6f7" />
          <stop offset="50%" stopColor="#c5ced2" />
          <stop offset="100%" stopColor="#8b969b" />
        </linearGradient>
        <pattern id="tv-tread" width="38" height="84" patternUnits="userSpaceOnUse">
          <rect
            x="0"
            y="20"
            width="24"
            height="14"
            rx="2"
            fill="none"
            stroke="#e8a05a"
            strokeWidth="2.2"
          />
          <rect
            x="19"
            y="50"
            width="24"
            height="14"
            rx="2"
            fill="none"
            stroke="#e8a05a"
            strokeWidth="2.2"
          />
        </pattern>
      </defs>
    </svg>
  );
}

function Tread({ width }: { width: number }) {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
      <path d={`M0 14 H${width}`} />
      <path d={`M0 70 H${width}`} />
      <rect width={width} height="84" fill="url(#tv-tread)" stroke="none" />
    </g>
  );
}

/** Shop art sits in the page background, clear of the numbers. */
export function TvShopArt() {
  return (
    <svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g transform="translate(-120,920) rotate(-28)" opacity="0.16">
        <Tread width={2400} />
      </g>
      <g transform="translate(980,240) rotate(-28)" opacity="0.1">
        <Tread width={900} />
      </g>
      <g opacity="0.11" transform="translate(1520,70) rotate(-18) scale(2.15)">
        <Tire />
      </g>
      <g opacity="0.1" transform="translate(40,620) rotate(16) scale(1.35)">
        <Tire />
      </g>
      <g opacity="0.09" transform="translate(1680,780) rotate(28) scale(1.05)">
        <Tire />
      </g>
      <g opacity="0.12" transform="translate(70,200) rotate(-38) scale(1.15)">
        <WrenchMark />
      </g>
      <g opacity="0.11" transform="translate(1780,430) rotate(12) scale(1.2)">
        <LugNut />
      </g>
      <g opacity="0.1" transform="translate(1280,980) scale(1.35)">
        <CarMark />
      </g>
      <g opacity="0.11" transform="translate(900,20) scale(1.05)">
        <GaugeMark />
      </g>
    </svg>
  );
}

function Tire() {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="40" cy="40" r="34" />
      <circle cx="40" cy="40" r="26.5" />
      <circle cx="40" cy="40" r="14.3" />
      <circle cx="40" cy="40" r="4.1" />
      <path d="M37.5 10.9 37.5 3.7h5.1l.1 7.2zM48.8 12.1l2.7-6.6 4.7 1.9-2.7 6.6zM58.8 17.6l5.1-5.1 3.6 3.6-5.1 5.1zM65.9 26.5l6.6-2.7 1.9 4.7-6.6 2.7zM69.1 37.5h7.2v5.1h-7.2zM67.9 48.8l6.6 2.7-1.9 4.7-6.6-2.7zM62.4 58.8l5.1 5.1-3.6 3.6-5.1-5.1zM53.5 65.9l2.7 6.6-4.7 1.9-2.7-6.6zM42.6 69.1v7.2h-5.1v-7.2zM31.2 67.9l-2.7 6.6-4.7-1.9 2.7-6.6zM21.2 62.4l-5.1 5.1-3.6-3.6 5.1-5.1zM14.1 53.5l-6.6 2.7-1.9-4.7 6.6-2.7zM10.9 42.6H3.7v-5.1h7.2zM12.1 31.2l-6.6-2.7 1.9-4.7 6.6 2.7zM17.6 21.2l-5.1-5.1 3.6-3.6 5.1 5.1zM26.5 14.1l-2.7-6.6 4.7-1.9 2.7 6.6z" />
      <path d="M40 34.6V26.4M45.2 38.3l7.8-2.5M43.2 44.4l4.8 6.6M36.8 44.4l-4.8 6.6M34.8 38.3l-7.8-2.5" />
    </g>
  );
}

function WrenchMark() {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M16 18a8 8 0 0 1 12.2 10L50.5 50.2a3.6 3.6 0 1 1-5.1 5.1L23 33.1A8 8 0 0 1 16 18" />
      <path d="M21 22.4 27.2 28.6" />
    </g>
  );
}

function LugNut() {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20 8h12l8 8v12l-8 8H20l-8-8V16z" />
      <circle cx="26" cy="22" r="7" />
      <path d="M23 19h6l2 3-2 3h-6l-2-3z" />
    </g>
  );
}

function CarMark() {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 52 9 42.5 17 39.2 22.5 26.5H51L58 39.2 72 42 76 52" />
      <path d="M6 52h6.2a10.2 10.2 0 0 1 19.6 0h15.6a10.2 10.2 0 0 1 19.6 0H76v4.5H70" />
      <circle cx="22" cy="55.2" r="8.2" />
      <circle cx="22" cy="55.2" r="3.6" />
      <circle cx="57.2" cy="55.2" r="8.2" />
      <circle cx="57.2" cy="55.2" r="3.6" />
      <path d="M24.2 39.2 27.4 28.6h21.8l6 10.6zM38.4 28.6v10.6M57.6 39.2 62.4 35.6M9.6 42.6H16" />
    </g>
  );
}

function GaugeMark() {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10 54a30.5 30.5 0 1 1 60 0" />
      <path d="M13.5 49h5M40 14.5v5.4M61.5 49h5" />
      <path d="M40 36.5 55 24" />
      <circle cx="40" cy="36.5" r="2.4" />
    </g>
  );
}

export function Watermark({ name }: { name: "gauge" | "tire" | "car" | "wrench" }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "gauge" && (
        <>
          <path d="M10 54a30.5 30.5 0 1 1 60 0" />
          <path d="M13.5 49h5M18.8 29.2l3.6 3.4M40 14.5v5.4M61.2 29.2l-3.6 3.4M61.5 49h5M24 22.2l2.8 3.6M56 22.2l-2.8 3.6" />
          <path d="M40 36.5 55 24" />
          <circle cx="40" cy="36.5" r="2.4" />
          <path d="M32.2 33.4c1.2-3.6 4.2-5.5 7.9-5.5 4.3 0 7.4 2.4 7.4 6 0 3.7-2.6 5.4-8 6.5-5.5 1.1-8.2 3.1-8.2 7.2 0 4 3.3 6.6 8.5 6.6 4 0 7.3-2 8.4-5.6" />
        </>
      )}
      {name === "tire" && <Tire />}
      {name === "car" && <CarMark />}
      {name === "wrench" && (
        <>
          <WrenchMark />
          <path d="M48 42.5 58 36.5 68 42.5 68 54.5 58 60.5 48 54.5z" />
          <path d="M53.2 45.6 58 42.8l4.8 2.8v5.8L58 54.2l-4.8-2.8z" />
        </>
      )}
    </svg>
  );
}

const STROKE = {
  fill: "none",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export function Glyph({
  name,
  tone,
}: {
  name: "profit" | "tire" | "car" | "wrench" | "shop" | "upcoming" | "done" | "calendar";
  tone: "green" | "orange" | "steel";
}) {
  const fill =
    tone === "orange"
      ? "url(#tv-icon-o)"
      : tone === "steel"
        ? "url(#tv-icon-n)"
        : "url(#tv-icon-g)";
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" {...STROKE}>
      {name === "profit" && (
        <>
          <path d="M8.5 32a15.5 15.5 0 1 1 31 0" />
          <path d="M24 12.2v3.4" />
          <text
            x="24"
            y="31.5"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontSize="16"
            fontWeight="700"
            fill={fill}
            stroke="none"
          >
            $
          </text>
        </>
      )}
      {name === "tire" && (
        <g transform="translate(4 4) scale(0.5)">
          <Tire />
        </g>
      )}
      {name === "car" && (
        <>
          <path d="M5 30.5 6.5 25.5 11 23.5 14.5 16.2h15.3L34 23.5l7.2 1.5L43.5 30.5" />
          <path d="M5 30.5h3.2a6.1 6.1 0 0 1 11.6 0H28a6.1 6.1 0 0 1 11.6 0h3.9v2.7h-3a3 3 0 0 1-2.7 1.6h-1.4" />
          <circle cx="14" cy="32.4" r="4.5" />
          <circle cx="14" cy="32.4" r="2" />
          <circle cx="33.8" cy="32.4" r="4.5" />
          <circle cx="33.8" cy="32.4" r="2" />
          <path d="M15.4 23.5 17.2 17.6h11.4l3.6 5.9zM23.6 17.6v5.9M33.6 23.5l2.6-1.9" />
        </>
      )}
      {name === "wrench" && (
        <>
          <path d="M9.5 13.5c2.3-2.3 6.2-2.1 8.2.6l1.3 1.7 2.2-2.2 2.1 2.1-2.2 2.2 11.4 11.4a2.15 2.15 0 0 1-3 3L18.1 21.9l-1.6 1.2c-2.7 2-6.6 1.6-8.6-.8-1.8-2.2-1.4-5.4.8-7.2z" />
          <path d="m13 17.2 3.2 3.2" />
          <path d="M28.6 27.2 35 23.6l6.4 3.6v7.2L35 38l-6.4-3.6z" />
          <path d="M32 29.4 35 27.7l3 1.7v3.2L35 34.3l-3-1.7z" />
        </>
      )}
      {name === "shop" && (
        <>
          <rect x="8.5" y="10" width="31" height="24.5" rx="2.2" />
          <path d="M13.5 29.2 16 23.2h16.2l2.4 6" />
          <path d="M13.5 29.2h3.7a3.15 3.15 0 0 1 6.1 0H25a3.15 3.15 0 0 1 6.1 0h3.5" />
          <circle cx="20.2" cy="30.3" r="2.35" />
          <circle cx="28.1" cy="30.3" r="2.35" />
          <path d="M16.6 23.2 18.2 19.2H30l1.6 4M24 10v3.2" />
        </>
      )}
      {name === "upcoming" && (
        <>
          <circle cx="24" cy="24" r="16.5" />
          <path d="M24 9.2v2.6M24 36.2v2.6M9.2 24h2.6M36.2 24h2.6M14.2 14.2l1.8 1.8M32 32l1.8 1.8M14.2 33.8l1.8-1.8M32 16l1.8-1.8" />
          <path d="M24 24V16.5M24 24l8.2 4.6" />
          <circle cx="24" cy="24" r="1.5" />
        </>
      )}
      {name === "done" && (
        <>
          <path d="M11 7.5V41" />
          <path d="M11 8h24.5l-2.7 7.2 3.2 7.3H11z" />
          <FlagBlocks />
        </>
      )}
      {name === "calendar" && (
        <>
          <rect x="9" y="11" width="30" height="27" rx="2.4" />
          <path d="M9 19.5h30M16 8.5v5M32 8.5v5M16.5 25h3.2M22.4 25h3.2M28.3 25h3.2M16.5 30.5h3.2M22.4 30.5h3.2" />
        </>
      )}
    </svg>
  );
}

function FlagBlocks() {
  const blocks = [
    [11.8, 8.8, 5.4],
    [22.6, 8.8, 5.4],
    [17.2, 13.1, 5.4],
    [28, 13.1, 5.2],
    [11.8, 17.4, 5.4],
    [22.6, 17.4, 5.4],
  ];
  return (
    <>
      {blocks.map(([x, y, width]) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={width}
          height="4.3"
          fill="currentColor"
          fillOpacity="0.55"
          stroke="none"
        />
      ))}
    </>
  );
}

export function WeatherGlyph({ name }: { name: WeatherIconName }) {
  const icon: Record<WeatherIconName, ReactNode> = {
    sun: (
      <>
        <circle cx="24" cy="24" r="8" />
        <path d="M24 8.5v3.4M24 36.1v3.4M8.5 24h3.4M36.1 24h3.4M13.2 13.2l2.4 2.4M32.4 32.4l2.4 2.4M13.2 34.8l2.4-2.4M32.4 15.6l2.4-2.4" />
      </>
    ),
    "sun-cloud": (
      <>
        <circle cx="20" cy="18" r="6" />
        <path d="M20 9.2v2.4M11.2 18h-2.4M13.4 11.4l-1.7-1.7M26.6 11.4l1.7-1.7" />
        <path d="M16.5 32.5h16.2a6.2 6.2 0 0 0 .4-12.4 8.2 8.2 0 0 0-15.5 2.2 5.4 5.4 0 0 0-1.1 10.2z" />
      </>
    ),
    cloud: (
      <path d="M14.5 33.5h18.4a7 7 0 0 0 .5-14 9.3 9.3 0 0 0-17.6 2.6A6.1 6.1 0 0 0 14.5 33.5z" />
    ),
    rain: (
      <>
        <path d="M14.5 26.5h18.4a7 7 0 0 0 .5-14 9.3 9.3 0 0 0-17.6 2.6A6.1 6.1 0 0 0 14.5 26.5z" />
        <path d="M18 31.5v4.2M24 32.2v4.2M30 31.5v4.2" />
      </>
    ),
    snow: (
      <>
        <path d="M14.5 25.5h18.4a7 7 0 0 0 .5-14 9.3 9.3 0 0 0-17.6 2.6A6.1 6.1 0 0 0 14.5 25.5z" />
        <path d="M19 31.5v5M19 34h-2.2M19 34h2.2M29 31.5v5M29 34h-2.2M29 34h2.2" />
      </>
    ),
    storm: (
      <>
        <path d="M14.5 25.2h18.4a7 7 0 0 0 .5-14 9.3 9.3 0 0 0-17.6 2.6A6.1 6.1 0 0 0 14.5 25.2z" />
        <path d="M26.5 25.5 21 33.5h6L22.2 41" />
      </>
    ),
    fog: (
      <>
        <path d="M14.5 24.5h18.4a7 7 0 0 0 .5-14 9.3 9.3 0 0 0-17.6 2.6A6.1 6.1 0 0 0 14.5 24.5z" />
        <path d="M14 30.5h20M16 35.5h16" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icon[name]}
    </svg>
  );
}
