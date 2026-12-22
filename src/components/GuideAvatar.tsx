"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { cn } from "@/lib/utils";

export type GuideAvatarState = "idle" | "listening" | "thinking" | "speaking";
export type GuideAvatarViseme = "closed" | "slight" | "open" | "round" | "wide";
export type GuideAvatarSize = "xs" | "sm" | "md" | "lg" | "call";

interface GuideAvatarProps {
  state: GuideAvatarState;
  /** Real-time normalized RMS amplitude (0..1) from a Web Audio AnalyserNode. */
  audioLevel?: number;
  /** Backward-compatible prop; mouth frames are now driven by audioLevel + state. */
  viseme?: GuideAvatarViseme;
  size?: GuideAvatarSize;
  className?: string;
}

const AVATAR_BASE = "/avatar/guide-idle.jpg";
const AVATAR_BLINK = "/avatar/guide-blink.jpg";
const AVATAR_TALK_MID = "/avatar/guide-talk-mid.jpg";
const AVATAR_TALK_OPEN = "/avatar/guide-talk-open.jpg";

const AVATAR_FRAMES = [AVATAR_BASE, AVATAR_BLINK, AVATAR_TALK_MID, AVATAR_TALK_OPEN];

const SIZE_CLASSES: Record<GuideAvatarSize, string> = {
  xs: "size-7",
  sm: "size-9",
  md: "size-14",
  lg: "size-24",
  call: "size-[156px] sm:size-[224px]",
};

const BREATHING_LEVELS = [0.12, 0.28, 0.18, 0.34, 0.1, 0.26];
const BLINK_MIN_MS = 3500;
const BLINK_MAX_MS = 5500;
const BLINK_DURATION_MS = 140;

/**
 * Layered 3D guide portrait built from four pixel-aligned frames
 * (idle / blink / talk-mid / talk-open). Mouth frames react to the live
 * audioLevel RMS value while speaking, with a gentle rhythmic fallback so the
 * lips never freeze when the analyser briefly reports silence.
 */
export function GuideAvatar({ state, audioLevel = 0, size = "md", className }: GuideAvatarProps) {
  const preloadedRef = useRef<HTMLImageElement[]>([]);
  const [blinking, setBlinking] = useState(false);
  const [fallbackLevel, setFallbackLevel] = useState(0);

  // Preload all four frames on mount so frame transitions have zero flicker.
  useEffect(() => {
    preloadedRef.current = AVATAR_FRAMES.map((src) => {
      const image = new window.Image();
      image.decoding = "async";
      image.src = src;
      return image;
    });
    return () => {
      preloadedRef.current = [];
    };
  }, []);

  // Periodic blink (~140ms) every 3.5-5.5s whenever the guide is not speaking.
  useEffect(() => {
    if (state === "speaking") {
      setBlinking(false);
      return;
    }
    let cancelled = false;
    let blinkTimer = 0;
    let clearTimer = 0;

    const schedule = () => {
      const delay = BLINK_MIN_MS + Math.random() * (BLINK_MAX_MS - BLINK_MIN_MS);
      blinkTimer = window.setTimeout(() => {
        if (cancelled) return;
        setBlinking(true);
        clearTimer = window.setTimeout(() => {
          if (cancelled) return;
          setBlinking(false);
          schedule();
        }, BLINK_DURATION_MS);
      }, delay);
    };

    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(blinkTimer);
      window.clearTimeout(clearTimer);
    };
  }, [state]);

  const rawLevel = Number.isFinite(audioLevel) ? Math.max(0, Math.min(1, audioLevel)) : 0;
  const hasLiveAudio = rawLevel > 0.01;

  // Gentle rhythmic fallback cadence when speaking while the analyser is silent.
  useEffect(() => {
    if (state !== "speaking" || hasLiveAudio) {
      setFallbackLevel(0);
      return;
    }
    let index = 0;
    setFallbackLevel(BREATHING_LEVELS[0] ?? 0.12);
    const timer = window.setInterval(() => {
      index = (index + 1) % BREATHING_LEVELS.length;
      setFallbackLevel(BREATHING_LEVELS[index] ?? 0.12);
    }, 160);
    return () => window.clearInterval(timer);
  }, [state, hasLiveAudio]);

  const speakingLevel =
    state === "speaking" ? (hasLiveAudio ? rawLevel : fallbackLevel || 0.14) : 0;
  const effectiveLevel = state === "listening" ? rawLevel : speakingLevel;

  const blinkOpacity = blinking && state !== "speaking" ? 1 : 0;
  const talkMidOpacity =
    state === "speaking" && speakingLevel >= 0.06 && speakingLevel < 0.22 ? 1 : 0;
  const talkOpenOpacity = state === "speaking" && speakingLevel >= 0.22 ? 1 : 0;
  const showHalos = state === "listening" || state === "speaking";

  return (
    <span
      className={cn(
        "guide-avatar relative inline-flex shrink-0 items-center justify-center rounded-full",
        SIZE_CLASSES[size],
        `guide-avatar--${state}`,
        className,
      )}
      style={{ "--guide-level": effectiveLevel.toFixed(3) } as CSSProperties}
      role="img"
      aria-label="Valley of the Commons guide avatar"
    >
      {showHalos ? (
        <span className="guide-halos" aria-hidden="true">
          <span
            className="guide-halo guide-halo--1"
            style={{
              transform: `scale(${(1.02 + effectiveLevel * 0.08).toFixed(3)})`,
              opacity: 0.62,
            }}
          />
          <span
            className="guide-halo guide-halo--2"
            style={{
              transform: `scale(${(1.02 + effectiveLevel * 0.16).toFixed(3)})`,
              opacity: 0.42,
            }}
          />
          <span
            className="guide-halo guide-halo--3"
            style={{
              transform: `scale(${(1.02 + effectiveLevel * 0.24).toFixed(3)})`,
              opacity: 0.26,
            }}
          />
        </span>
      ) : null}

      <span className="guide-portrait">
        <Image
          src={AVATAR_BASE}
          alt=""
          fill
          sizes="256px"
          draggable={false}
          className="guide-frame guide-frame--base object-cover"
        />
        <Image
          src={AVATAR_BLINK}
          alt=""
          fill
          sizes="256px"
          draggable={false}
          aria-hidden="true"
          className="guide-frame guide-frame--blink object-cover"
          style={{ opacity: blinkOpacity }}
        />
        <Image
          src={AVATAR_TALK_MID}
          alt=""
          fill
          sizes="256px"
          draggable={false}
          aria-hidden="true"
          className="guide-frame guide-frame--talk-mid object-cover"
          style={{ opacity: talkMidOpacity }}
        />
        <Image
          src={AVATAR_TALK_OPEN}
          alt=""
          fill
          sizes="256px"
          draggable={false}
          aria-hidden="true"
          className="guide-frame guide-frame--talk-open object-cover"
          style={{ opacity: talkOpenOpacity }}
        />
      </span>
    </span>
  );
}
