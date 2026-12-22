"use client";

import { useId } from "react";

import { cn } from "@/lib/utils";

export type GuideAvatarState = "idle" | "listening" | "thinking" | "speaking";
export type GuideAvatarViseme = "closed" | "slight" | "open" | "round" | "wide";

interface GuideAvatarProps {
  state: GuideAvatarState;
  viseme: GuideAvatarViseme;
  size?: "sm" | "md";
  className?: string;
}

function MouthShape({ viseme }: { viseme: GuideAvatarViseme }) {
  switch (viseme) {
    case "slight":
      return (
        <path
          d="M54.2 68.4 Q60 70.8 65.8 68.4 Q64.2 73.4 60 73.4 Q55.8 73.4 54.2 68.4 Z"
          fill="#6b2c26"
          stroke="#9b4a3f"
          strokeWidth="0.9"
          strokeLinejoin="round"
        />
      );
    case "open":
      return (
        <>
          <path
            d="M52.8 67.4 Q60 65.8 67.2 67.4 Q66 77.4 60 77.4 Q54 77.4 52.8 67.4 Z"
            fill="#5c2520"
            stroke="#9b4a3f"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path
            d="M55.6 74.4 Q60 72.6 64.4 74.4 Q62.6 77 60 77 Q57.4 77 55.6 74.4 Z"
            fill="#d97757"
            fillOpacity="0.85"
          />
        </>
      );
    case "round":
      return (
        <>
          <ellipse
            cx="60"
            cy="70.6"
            rx="4.1"
            ry="5"
            fill="#5c2520"
            stroke="#9b4a3f"
            strokeWidth="1"
          />
          <ellipse cx="60" cy="73.2" rx="2.2" ry="1.6" fill="#d97757" fillOpacity="0.7" />
        </>
      );
    case "wide":
      return (
        <>
          <path
            d="M51.4 67.8 Q60 65 68.6 67.8 Q67 76 60 76 Q53 76 51.4 67.8 Z"
            fill="#5c2520"
            stroke="#9b4a3f"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path
            d="M53.6 68.4 Q60 66.9 66.4 68.4 L65.7 70.3 Q60 69 54.3 70.3 Z"
            fill="#fff8df"
            fillOpacity="0.92"
          />
          <path
            d="M56.4 73.4 Q60 72.3 63.6 73.4 Q62 75.8 60 75.8 Q58 75.8 56.4 73.4 Z"
            fill="#d97757"
            fillOpacity="0.75"
          />
        </>
      );
    case "closed":
    default:
      return (
        <path
          d="M53.6 68.8 Q60 72.4 66.4 68.8"
          fill="none"
          stroke="#9b4a3f"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      );
  }
}

/**
 * Editorial illustrated guide portrait with idle, listening, thinking, and
 * speaking states plus five lip-sync visemes. Palette: deep pine, warm
 * parchment, terracotta/coral, and sage.
 */
export function GuideAvatar({ state, viseme, size = "md", className }: GuideAvatarProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mouthViseme = state === "speaking" ? viseme : "closed";

  return (
    <span
      className={cn(
        "guide-avatar relative inline-flex shrink-0 items-center justify-center rounded-full",
        size === "sm" ? "size-10" : "size-[76px]",
        `guide-avatar--${state}`,
        className,
      )}
    >
      <svg
        viewBox="0 0 120 120"
        role="img"
        aria-label="Valley of the Commons guide avatar"
        className="h-full w-full overflow-visible"
      >
        <defs>
          <radialGradient id={`${uid}-bg`} cx="42%" cy="34%" r="78%">
            <stop offset="0%" stopColor="#fffaf0" />
            <stop offset="55%" stopColor="#f9ebc9" />
            <stop offset="100%" stopColor="#efdcb4" />
          </radialGradient>
          <linearGradient id={`${uid}-skin`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f7cdae" />
            <stop offset="100%" stopColor="#e6ad86" />
          </linearGradient>
          <linearGradient id={`${uid}-hair`} x1="0" y1="0" x2="0.4" y2="1">
            <stop offset="0%" stopColor="#2a463b" />
            <stop offset="100%" stopColor="#162e26" />
          </linearGradient>
          <linearGradient id={`${uid}-jacket`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2b5c4a" />
            <stop offset="100%" stopColor="#162e26" />
          </linearGradient>
          <clipPath id={`${uid}-clip`}>
            <circle cx="60" cy="60" r="56" />
          </clipPath>
        </defs>

        {/* State rings */}
        {state === "listening" ? (
          <>
            <circle
              className="guide-listen-ring"
              cx="60"
              cy="60"
              r="57"
              fill="none"
              stroke="#6b8f7a"
              strokeWidth="2.2"
            />
            <circle
              className="guide-listen-ring guide-listen-ring--delay"
              cx="60"
              cy="60"
              r="57"
              fill="none"
              stroke="#6b8f7a"
              strokeWidth="1.8"
            />
          </>
        ) : null}
        {state === "thinking" ? (
          <circle
            className="guide-thinking-halo"
            cx="60"
            cy="60"
            r="57"
            fill="none"
            stroke="#f6be57"
            strokeWidth="2.2"
            strokeDasharray="3 8"
            strokeLinecap="round"
          />
        ) : null}
        {state === "speaking" ? (
          <circle
            className="guide-speaking-glow"
            cx="60"
            cy="60"
            r="57"
            fill="none"
            stroke="#e87058"
            strokeWidth="2.4"
          />
        ) : null}

        {/* Medallion interior */}
        <g clipPath={`url(#${uid}-clip)`}>
          <circle cx="60" cy="60" r="56" fill={`url(#${uid}-bg)`} />
          <circle cx="88" cy="26" r="14" fill="#f6be57" fillOpacity="0.2" />
          <path
            d="M2 99 Q26 78 47 91 T93 85 T124 95 L124 122 L2 122 Z"
            fill="#6b8f7a"
            fillOpacity="0.24"
          />
          <path
            d="M4 108 Q32 92 58 101 T122 103 L122 122 L2 122 Z"
            fill="#214e3f"
            fillOpacity="0.12"
          />
          <path
            d="M84 96 Q77 102 80 109 Q83 114 76 122"
            fill="none"
            stroke="#6b8f7a"
            strokeWidth="1.4"
            strokeOpacity="0.4"
            strokeLinecap="round"
          />

          {/* Figure */}
          <g className="guide-figure">
            {/* Neck */}
            <path
              d="M52 75 L52 88 Q60 93 68 88 L68 75 Z"
              fill="#d99a78"
            />

            {/* Torso */}
            <g className="guide-body">
              <path
                d="M18 120 C20 102 34 92 50 88 L60 101 L70 88 C86 92 100 102 102 120 Z"
                fill={`url(#${uid}-jacket)`}
              />
              <path
                d="M34 98 L40 118"
                stroke="#fff8df"
                strokeOpacity="0.12"
                strokeWidth="0.9"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M86 98 L80 118"
                stroke="#fff8df"
                strokeOpacity="0.12"
                strokeWidth="0.9"
                strokeLinecap="round"
                fill="none"
              />
              {/* Collar / scarf */}
              <path
                d="M49 87.5 Q60 96.5 71 87.5 L72.5 91.5 Q60 101.5 47.5 91.5 Z"
                fill="#d97757"
              />
              <path
                d="M52.5 90.5 Q60 96.5 67.5 90.5"
                fill="none"
                stroke="#f7a297"
                strokeOpacity="0.7"
                strokeWidth="1"
                strokeLinecap="round"
              />
              {/* Sage pin */}
              <circle cx="37.5" cy="105" r="2.5" fill="#6b8f7a" />
              <circle cx="37.5" cy="105" r="1" fill="#fff8df" fillOpacity="0.7" />
            </g>

            {/* Head */}
            <g className="guide-head">
              {/* Hair bun + back hair */}
              <circle cx="79" cy="31" r="8.5" fill="#162e26" />
              <path
                d="M37 57 C35 35 46 22 60 22 C74 22 85 35 83 57 C84 69 80 81 74 84 L46 84 C40 81 36 69 37 57 Z"
                fill={`url(#${uid}-hair)`}
              />

              {/* Ears + earrings */}
              <ellipse cx="41.5" cy="57" rx="3" ry="4.6" fill="#e6ad86" />
              <ellipse cx="78.5" cy="57" rx="3" ry="4.6" fill="#e6ad86" />
              <circle cx="41" cy="64" r="1.8" fill="#6b8f7a" />
              <circle cx="79" cy="64" r="1.8" fill="#6b8f7a" />

              {/* Face */}
              <path
                d="M42.5 53 C42.5 38 50 30.5 60 30.5 C70 30.5 77.5 38 77.5 53 C77.5 67 70 79.5 60 79.5 C50 79.5 42.5 67 42.5 53 Z"
                fill={`url(#${uid}-skin)`}
              />
              {/* Soft jaw shading */}
              <path
                d="M70 71 C73.5 66 75.5 60 76.5 54 C76 66 70.5 77 60 79.5 C63.5 78.5 67.5 75.5 70 71 Z"
                fill="#d99a78"
                fillOpacity="0.35"
              />

              {/* Front hair */}
              <path
                d="M39.5 54 C37.5 35 47 23 61 23.5 C75 24 82.5 34 81 52 C77.5 43.5 70.5 38.5 62.5 38.5 C54 38.5 47.5 43 44 50.5 C42.8 52.4 41 54 39.5 54 Z"
                fill={`url(#${uid}-hair)`}
              />
              <path
                d="M47 34 C55 28.5 67 29.5 75 36.5"
                fill="none"
                stroke="#6b8f7a"
                strokeOpacity="0.3"
                strokeWidth="1.2"
                strokeLinecap="round"
              />

              {/* Brows */}
              <g className="guide-brows">
                <path
                  d="M45.5 46.4 Q50 44.6 54.5 46.3"
                  fill="none"
                  stroke="#2c3a33"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
                <path
                  d="M65.5 46.3 Q70 44.6 74.5 46.4"
                  fill="none"
                  stroke="#2c3a33"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </g>

              {/* Eyes */}
              <ellipse cx="50" cy="52.4" rx="4.6" ry="3" fill="#fff8df" />
              <ellipse cx="70" cy="52.4" rx="4.6" ry="3" fill="#fff8df" />
              <g className="guide-pupils">
                <circle cx="50.4" cy="52.5" r="2.05" fill="#214e3f" />
                <circle cx="50.4" cy="52.5" r="1.05" fill="#10201a" />
                <circle cx="49.7" cy="51.8" r="0.6" fill="#fff8df" />
                <circle cx="70.4" cy="52.5" r="2.05" fill="#214e3f" />
                <circle cx="70.4" cy="52.5" r="1.05" fill="#10201a" />
                <circle cx="69.7" cy="51.8" r="0.6" fill="#fff8df" />
              </g>
              <path
                d="M45.4 51.6 Q50 49.5 54.6 51.6"
                fill="none"
                stroke="#3a2f28"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              <path
                d="M65.4 51.6 Q70 49.5 74.6 51.6"
                fill="none"
                stroke="#3a2f28"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
              <rect
                className="guide-eyelid"
                x="45.2"
                y="49"
                width="9.6"
                height="6.8"
                rx="3.4"
                fill="#e9b690"
              />
              <rect
                className="guide-eyelid"
                x="65.2"
                y="49"
                width="9.6"
                height="6.8"
                rx="3.4"
                fill="#e9b690"
              />

              {/* Nose + cheeks */}
              <path
                d="M60 54 C59.2 57.5 58.4 60 60.2 61.6"
                fill="none"
                stroke="#c68a6a"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
              <ellipse cx="46.5" cy="63.5" rx="4.2" ry="2.4" fill="#e87058" fillOpacity="0.18" />
              <ellipse cx="73.5" cy="63.5" rx="4.2" ry="2.4" fill="#e87058" fillOpacity="0.18" />

              {/* Mouth */}
              <g className={cn("guide-mouth", `guide-mouth--${mouthViseme}`)}>
                <MouthShape viseme={mouthViseme} />
              </g>
            </g>
          </g>

          {/* Listening waveform pill */}
          {state === "listening" ? (
            <g className="guide-wave-group">
              <rect
                x="43"
                y="103.5"
                width="34"
                height="12"
                rx="6"
                fill="#162e26"
                fillOpacity="0.92"
              />
              <rect className="guide-wave-bar" x="47.6" y="105.5" width="2.4" height="8" rx="1.2" fill="#7bb195" />
              <rect className="guide-wave-bar" x="53.2" y="105.5" width="2.4" height="8" rx="1.2" fill="#7bb195" />
              <rect className="guide-wave-bar" x="58.8" y="105.5" width="2.4" height="8" rx="1.2" fill="#f7a297" />
              <rect className="guide-wave-bar" x="64.4" y="105.5" width="2.4" height="8" rx="1.2" fill="#7bb195" />
              <rect className="guide-wave-bar" x="70" y="105.5" width="2.4" height="8" rx="1.2" fill="#7bb195" />
            </g>
          ) : null}
        </g>

        {/* Medallion rim */}
        <circle
          cx="60"
          cy="60"
          r="55.2"
          fill="none"
          stroke="#fff8df"
          strokeOpacity="0.55"
          strokeWidth="1"
        />
        <circle cx="60" cy="60" r="56.5" fill="none" stroke="var(--primary, #214e3f)" strokeWidth="2.4" />
      </svg>
    </span>
  );
}
