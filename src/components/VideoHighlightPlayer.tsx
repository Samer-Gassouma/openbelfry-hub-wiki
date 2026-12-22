"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { Eye, EyeOff, Film, Mic } from "lucide-react";

import type { WikiHighlight } from "@/lib/db";
import { formatTimestamp } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { Button } from "./ui/button";
import { Card } from "./ui/card";

interface VideoHighlightPlayerProps {
  videoUrl: string;
  highlights: WikiHighlight[];
  title?: string;
}

interface VoiceNotePlayerProps {
  audioUrl: string;
  title?: string;
}

function hasBox(highlight: WikiHighlight): highlight is WikiHighlight & { box_2d: number[] } {
  return Array.isArray(highlight.box_2d) && highlight.box_2d.length === 4;
}

/**
 * Clean shadcn Card video player with an SVG bounding-box overlay for active
 * AI highlights, a floating label pill, and seekable timestamp chips.
 */
export function VideoHighlightPlayer({
  videoUrl,
  highlights,
  title,
}: VideoHighlightPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [showBoxes, setShowBoxes] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(0);
    const update = () => setCurrentTime(video.currentTime || 0);
    video.addEventListener("timeupdate", update);
    video.addEventListener("seeked", update);
    video.addEventListener("loadedmetadata", update);
    return () => {
      video.removeEventListener("timeupdate", update);
      video.removeEventListener("seeked", update);
      video.removeEventListener("loadedmetadata", update);
    };
  }, [videoUrl]);

  const boxedHighlights = useMemo(() => highlights.filter(hasBox), [highlights]);

  const activeHighlights = useMemo(
    () =>
      highlights.filter(
        (highlight) =>
          currentTime >= highlight.start_sec && currentTime <= highlight.end_sec,
      ),
    [highlights, currentTime],
  );
  const activeHighlight = activeHighlights[0] ?? null;

  function seekTo(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    const target = Math.max(0, seconds);
    video.currentTime = target;
    setCurrentTime(target);
    void video.play().catch(() => {
      // Autoplay may be blocked; the user can press play on the native controls.
    });
  }

  return (
    <Card className="gap-0 overflow-hidden rounded-lg border border-border bg-card py-0 shadow-none">
      {title ? (
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5 text-sm font-medium text-foreground">
          <Film className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{title}</span>
        </div>
      ) : null}

      <div className="relative aspect-video w-full overflow-hidden bg-black">
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          src={videoUrl}
          className="h-full w-full object-contain"
        />

        <svg
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden="true"
        >
          {showBoxes
            ? activeHighlights.map((highlight, index) => {
                if (!hasBox(highlight)) return null;
                const [ymin, xmin, ymax, xmax] = highlight.box_2d;
                const width = Math.max(0, xmax - xmin);
                const height = Math.max(0, ymax - ymin);
                if (width === 0 || height === 0) return null;
                return (
                  <rect
                    key={`${highlight.start_sec}-${highlight.end_sec}-${index}`}
                    x={xmin}
                    y={ymin}
                    width={width}
                    height={height}
                    fill="currentColor"
                    fillOpacity={0.08}
                    stroke="currentColor"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                    className="text-brand"
                  />
                );
              })
            : null}
        </svg>

        <AnimatePresence>
          {activeHighlight ? (
            <motion.div
              key={`${activeHighlight.start_sec}-${activeHighlight.end_sec}-${activeHighlight.label}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-1.5rem)] rounded-md border border-border bg-background/90 px-2.5 py-1.5 text-xs text-foreground shadow-sm backdrop-blur-sm"
            >
              <span className="font-semibold">{activeHighlight.label}</span>
              {activeHighlight.note ? (
                <span className="ml-1.5 text-muted-foreground">
                  {activeHighlight.note}
                </span>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Film className="size-3.5" aria-hidden="true" />
          Highlights ({highlights.length})
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowBoxes((previous) => !previous)}
          disabled={boxedHighlights.length === 0}
          aria-pressed={showBoxes}
        >
          {showBoxes ? (
            <EyeOff className="size-3.5" aria-hidden="true" />
          ) : (
            <Eye className="size-3.5" aria-hidden="true" />
          )}
          {showBoxes ? "Hide boxes" : "Show boxes"}
        </Button>
      </div>

      <div className="px-3.5 py-3">
        {highlights.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {highlights.map((highlight, index) => {
              const active =
                currentTime >= highlight.start_sec && currentTime <= highlight.end_sec;
              return (
                <button
                  key={`${highlight.start_sec}-${highlight.end_sec}-${index}`}
                  type="button"
                  onClick={() => seekTo(highlight.start_sec)}
                  title={highlight.note || highlight.label}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                    active
                      ? "border-brand/40 bg-brand/10 text-brand"
                      : "border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                >
                  <span className="font-medium tabular-nums">
                    {formatTimestamp(highlight.start_sec)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{highlight.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No video highlights yet.</p>
        )}
      </div>
    </Card>
  );
}

/** Compact shadcn Card wrapper around a native audio control. */
export function VoiceNotePlayer({ audioUrl, title }: VoiceNotePlayerProps) {
  return (
    <Card className="gap-0 overflow-hidden rounded-lg border border-border bg-card py-0 shadow-none">
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
          <Mic className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">Voice recording</p>
          {title ? (
            <p className="truncate text-xs text-muted-foreground">{title}</p>
          ) : null}
        </div>
      </div>
      <div className="px-4 pb-4">
        <audio controls src={audioUrl} className="w-full" />
      </div>
    </Card>
  );
}
