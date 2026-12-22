"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  FileText,
  MessageSquare,
  Mic,
  PhoneOff,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";

import type { ChatSource } from "@/lib/chat-grounding";
import { cn } from "@/lib/utils";

import { GuideAvatar, type GuideAvatarState } from "./GuideAvatar";

export interface CallModeMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  grounded?: boolean;
  sources?: ChatSource[];
}

interface CallModeOverlayProps {
  avatarState: GuideAvatarState;
  audioLevel: number;
  messages: CallModeMessage[];
  loading: boolean;
  listening: boolean;
  muted: boolean;
  notice: string | null;
  error: string | null;
  onToggleMic: () => void;
  onToggleMute: () => void;
  onSwitchToText: () => void;
  onEndCall: () => void;
}

const CALL_AVATAR_SIZE = 236;
const RING_OFFSETS = [16, 58, 100, 142];
const EQ_BAR_WEIGHTS = [
  0.3, 0.5, 0.72, 0.9, 1, 0.82, 0.62, 0.45, 0.34, 0.52, 0.76, 0.92, 1, 0.86, 0.66, 0.48,
  0.36, 0.56, 0.78, 0.9, 0.7, 0.5, 0.34, 0.26,
];

function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

function statusTextFor(state: GuideAvatarState): string {
  switch (state) {
    case "listening":
      return "Listening...";
    case "thinking":
      return "Thinking...";
    case "speaking":
      return "Speaking...";
    case "idle":
    default:
      return "Ready — Tap mic to talk";
  }
}

/**
 * Full-screen call experience: centered 3D guide avatar with live reactive
 * sound waves and equalizer bars, live captions with grounded citations, and
 * call controls. Styled for Valley of the Commons light & dark themes.
 */
export function CallModeOverlay({
  avatarState,
  audioLevel,
  messages,
  loading,
  listening,
  muted,
  notice,
  error,
  onToggleMic,
  onToggleMute,
  onSwitchToText,
  onEndCall,
}: CallModeOverlayProps) {
  const [seconds, setSeconds] = useState(0);
  const endCallRef = useRef(onEndCall);
  endCallRef.current = onEndCall;

  // Live call duration timer.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSeconds((value) => value + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Lock page scroll while the call overlay is open.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // Escape ends the call.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        endCallRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  let latestUser: CallModeMessage | undefined;
  let latestAssistant: CallModeMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (!latestAssistant && message.role === "assistant") latestAssistant = message;
    if (!latestUser && message.role === "user") latestUser = message;
    if (latestAssistant && latestUser) break;
  }

  const level = Number.isFinite(audioLevel) ? Math.max(0, Math.min(1, audioLevel)) : 0;
  const active = avatarState === "listening" || avatarState === "speaking";
  const barLevel = active ? level : 0;
  const statusLabel = statusTextFor(avatarState);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Valley of the Commons Guide voice call"
      className="call-mode-backdrop fixed inset-0 z-50 flex flex-col overflow-hidden text-foreground"
    >
      {/* Top bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-5 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate font-serif text-base font-semibold leading-tight text-heading sm:text-lg">
            Valley of the Commons Guide
          </h2>
          <p className="text-[11px] text-muted-foreground">
            Grounded in the website &amp; wiki
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            aria-live="polite"
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-3 py-1 text-[11px] font-medium text-primary shadow-sm backdrop-blur"
          >
            <span
              className={cn(
                "size-1.5 rounded-full bg-primary",
                avatarState !== "idle" && "animate-pulse",
              )}
            />
            {statusLabel}
          </span>
          <span
            className="inline-flex items-center rounded-full border border-border bg-card/75 px-3 py-1 text-xs font-medium tabular-nums text-muted-foreground shadow-sm backdrop-blur"
            aria-label="Call duration"
          >
            {formatClock(seconds)}
          </span>
        </div>
      </header>

      {/* Main stage: avatar + reactive waves + equalizer + captions */}
      <main className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-4 py-3 sm:gap-4 sm:px-6">
        <div className="relative flex items-center justify-center py-2">
          {RING_OFFSETS.map((offset, ring) => {
            const diameter = CALL_AVATAR_SIZE + offset;
            const scale = 1 + level * (0.05 + ring * 0.018);
            const opacity = active
              ? Math.min(0.85, Math.max(0.08, 0.38 - ring * 0.075) * (0.6 + level * 0.8))
              : 0.12;
            return (
              <span
                key={offset}
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 rounded-full border"
                style={{
                  width: `${diameter}px`,
                  height: `${diameter}px`,
                  borderColor: avatarState === "speaking" ? "var(--coral)" : "var(--sage)",
                  opacity,
                  transform: `translate(-50%, -50%) scale(${scale.toFixed(3)})`,
                  transition: "transform 90ms linear, opacity 120ms linear",
                }}
              />
            );
          })}
          <GuideAvatar state={avatarState} audioLevel={audioLevel} size="call" className="relative z-10" />
        </div>

        {/* Live reactive equalizer bars */}
        <div
          aria-hidden="true"
          className="flex h-11 items-center justify-center gap-1"
        >
          {EQ_BAR_WEIGHTS.map((weight, index) => {
            const height = 4 + barLevel * weight * 38;
            return (
              <span
                key={index}
                className="w-[3px] rounded-full"
                style={{
                  height: `${height.toFixed(1)}px`,
                  opacity: active ? 0.55 + weight * 0.45 : 0.3,
                  backgroundColor:
                    avatarState === "speaking"
                      ? "var(--coral)"
                      : avatarState === "listening"
                        ? "var(--sage)"
                        : "var(--border)",
                  transition: "height 80ms linear, opacity 160ms ease",
                }}
              />
            );
          })}
        </div>

        {/* Live caption card */}
        <section
          aria-live="polite"
          className="w-full max-w-2xl rounded-2xl border border-border bg-card/85 px-4 py-3.5 shadow-xl backdrop-blur-md sm:px-5"
        >
          {latestUser ? (
            <p className="mb-2.5 border-b border-border/70 pb-2 text-xs leading-relaxed text-muted-foreground">
              <span className="mr-1.5 font-semibold uppercase tracking-wide text-primary">
                You
              </span>
              <span className="break-words">{latestUser.content}</span>
            </p>
          ) : null}

          {latestAssistant ? (
            <>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                    latestAssistant.grounded
                      ? "bg-primary/10 text-primary"
                      : "bg-terracotta/10 text-terracotta",
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      latestAssistant.grounded ? "bg-primary" : "bg-terracotta",
                    )}
                  />
                  {latestAssistant.grounded ? "Grounded" : "Not in wiki"}
                </span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground sm:text-[15px]">
                {latestAssistant.content}
              </p>
              {latestAssistant.sources && latestAssistant.sources.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {latestAssistant.sources.map((source, index) =>
                    source.kind === "wiki" ? (
                      <Link
                        key={`${latestAssistant.id}-call-source-${index}`}
                        href={source.url}
                        onClick={() => onEndCall()}
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground no-underline transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
                      >
                        <FileText className="size-3 shrink-0" />
                        <span className="truncate">{source.title}</span>
                      </Link>
                    ) : (
                      <a
                        key={`${latestAssistant.id}-call-source-${index}`}
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground no-underline transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
                      >
                        <ExternalLink className="size-3 shrink-0" />
                        <span className="truncate">{source.title}</span>
                      </a>
                    ),
                  )}
                </div>
              ) : null}
            </>
          ) : !loading ? (
            <div className="space-y-1">
              <p className="font-serif text-base text-heading">Welcome to the valley.</p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Tap the mic below and ask me anything about the Valley of the Commons website or
                this wiki.
              </p>
            </div>
          ) : null}

          {loading ? (
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <span className="size-1.5 animate-pulse rounded-full bg-sage" />
                <span
                  className="size-1.5 animate-pulse rounded-full bg-sage"
                  style={{ animationDelay: "150ms" }}
                />
                <span
                  className="size-1.5 animate-pulse rounded-full bg-sage"
                  style={{ animationDelay: "300ms" }}
                />
              </span>
              Checking the website &amp; wiki…
            </div>
          ) : null}

          {notice ? (
            <div
              role="status"
              className="mt-2.5 rounded-xl border border-glow/40 bg-glow/10 px-3 py-2 text-xs text-foreground"
            >
              {notice}
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="mt-2.5 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          ) : null}
        </section>
      </main>

      {/* Call controls */}
      <footer className="relative z-10 mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 pb-6 pt-2 sm:gap-4 sm:px-6">
        <div className="flex items-center justify-start gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={muted}
            aria-label={muted ? "Unmute guide audio" : "Mute guide audio"}
            title={muted ? "Unmute audio" : "Mute audio"}
            className={cn(
              "inline-flex size-12 shrink-0 items-center justify-center rounded-full border shadow-md backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              muted
                ? "border-terracotta/50 bg-terracotta/15 text-terracotta"
                : "border-border bg-card/90 text-foreground hover:bg-secondary",
            )}
          >
            {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
          </button>
          <button
            type="button"
            onClick={onSwitchToText}
            aria-label="Switch to text chat"
            title="Switch to text chat"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-border bg-card/90 px-3 text-sm font-medium text-foreground no-underline shadow-md backdrop-blur transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-4"
          >
            <MessageSquare className="size-4 shrink-0" />
            <span className="hidden sm:inline">Text chat</span>
          </button>
        </div>

        <div className="justify-self-center">
          <button
            type="button"
            onClick={onToggleMic}
            disabled={loading}
            aria-label={listening ? "Stop speaking and send question" : "Start speaking"}
            title={listening ? "Stop and send" : "Start speaking"}
            className={cn(
              "relative inline-flex size-16 items-center justify-center rounded-full shadow-xl transition-all duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/40 disabled:opacity-50",
              listening
                ? "bg-terracotta text-white ring-4 ring-terracotta/30"
                : "bg-primary text-primary-foreground hover:bg-brand-hover",
            )}
          >
            {listening ? (
              <>
                <span
                  aria-hidden="true"
                  className="absolute inset-0 animate-ping rounded-full bg-terracotta/35"
                />
                <Square className="relative size-5" />
              </>
            ) : (
              <Mic className="size-6" />
            )}
          </button>
        </div>

        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onEndCall}
            aria-label="End call"
            title="End call"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-red-600 px-3 text-sm font-semibold text-white shadow-md transition-colors hover:bg-red-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-red-400/50 sm:px-4"
          >
            <PhoneOff className="size-4 shrink-0" />
            <span className="hidden sm:inline">End call</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
