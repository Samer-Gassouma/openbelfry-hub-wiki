"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { WikiHighlight } from "@/lib/db";
import { formatTimestamp } from "@/lib/hub-constants";

interface VideoHighlightPlayerProps {
  src?: string | null;
  poster?: string | null;
  highlights?: WikiHighlight[];
  title?: string;
  className?: string;
}

function clampBox(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1000, Math.max(0, value));
}

interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function normalizeHighlightBox(box: number[] | null | undefined): NormalizedBox | null {
  if (!box || box.length < 4) return null;
  const [ymin, xmin, ymax, xmax] = box.map(clampBox);
  const x = Math.min(xmin, xmax);
  const y = Math.min(ymin, ymax);
  const width = Math.abs(xmax - xmin);
  const height = Math.abs(ymax - ymin);
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * HTML5 video player with a synced SVG highlight overlay.
 * Draws bounding boxes for `box_2d` = [ymin, xmin, ymax, xmax] (0–1000)
 * while playback is inside [start_sec, end_sec], plus clickable timeline chips.
 */
export function VideoHighlightPlayer({
  src,
  poster,
  highlights = [],
  title,
  className,
}: VideoHighlightPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [stageSize, setStageSize] = useState({ width: 640, height: 360 });

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => {
      const rect = stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setCurrentTime(0);
  }, [src]);

  const activeIndex = useMemo(() => {
    return highlights.findIndex(
      (highlight) =>
        currentTime >= highlight.start_sec && currentTime <= highlight.end_sec,
    );
  }, [currentTime, highlights]);

  const activeHighlight = activeIndex >= 0 ? highlights[activeIndex] : null;
  const activeBox = normalizeHighlightBox(activeHighlight?.box_2d);

  function syncTime(video: HTMLVideoElement) {
    setCurrentTime(video.currentTime);
  }

  function seekToHighlight(highlight: WikiHighlight) {
    const video = videoRef.current;
    setCurrentTime(highlight.start_sec);
    if (video && src) {
      try {
        video.currentTime = highlight.start_sec;
      } catch {
        // ignore seek errors before metadata loads
      }
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // autoplay may be blocked; user can press play manually
        });
      }
    }
  }

  // In the 1000×1000 viewBox stretched to the stage, scale y by width/height so
  // the SVG callout text stays typographically crisp instead of stretched.
  const aspectScale = stageSize.height > 0 ? stageSize.width / stageSize.height : 16 / 9;
  const localFont = Math.max(12, (13 * 1000) / Math.max(1, stageSize.width));
  const labelText = activeHighlight
    ? `${formatTimestamp(activeHighlight.start_sec)} · ${activeHighlight.label}`
    : "";
  const clippedLabel = labelText.length > 46 ? `${labelText.slice(0, 45)}…` : labelText;
  const labelPad = localFont * 0.55;
  const labelWidth = clippedLabel.length * localFont * 0.58 + labelPad * 2;
  const labelHeight = localFont * 1.55;
  const labelOffsetX = activeBox ? Math.min(activeBox.x, Math.max(0, 1000 - labelWidth)) : 0;
  const labelY = activeBox
    ? activeBox.y > labelHeight * aspectScale + 4
      ? activeBox.y - labelHeight * aspectScale - 4
      : activeBox.y + 4
    : 0;
  const labelOffsetY = activeBox
    ? Math.min(labelY, 1000 - labelHeight * aspectScale)
    : 0;

  return (
    <div className={className ? `vhp ${className}` : "vhp"}>
      <div className="vhp-stage" ref={stageRef}>
        {src ? (
          <video
            ref={videoRef}
            className="vhp-video"
            src={src}
            poster={poster ?? undefined}
            controls
            playsInline
            preload="metadata"
            onTimeUpdate={(event) => syncTime(event.currentTarget)}
            onSeeked={(event) => syncTime(event.currentTarget)}
            onLoadedMetadata={(event) => syncTime(event.currentTarget)}
          >
            Your browser does not support embedded video playback.
          </video>
        ) : (
          <div className="vhp-placeholder">
            <div className="vhp-placeholder-grid" aria-hidden="true" />
            <div className="vhp-placeholder-body">
              <span className="vhp-live-badge">Highlight walkthrough</span>
              <strong>{activeHighlight?.label ?? title ?? "Interactive highlights"}</strong>
              <span>
                {activeHighlight?.note ??
                  "No video file is attached to this page yet. Tap a highlight chip below to preview its bounding box and callout."}
              </span>
            </div>
          </div>
        )}

        <svg
          className="vhp-overlay"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {activeBox ? (
            <>
              <rect
                x={activeBox.x}
                y={activeBox.y}
                width={activeBox.width}
                height={activeBox.height}
                fill="rgba(56, 224, 194, 0.10)"
                stroke="#38e0c2"
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={activeBox.x}
                y1={activeBox.y}
                x2={activeBox.x + Math.min(48, activeBox.width)}
                y2={activeBox.y}
                stroke="#eafffb"
                strokeWidth={4}
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={activeBox.x}
                y1={activeBox.y}
                x2={activeBox.x}
                y2={activeBox.y + Math.min(48, activeBox.height)}
                stroke="#eafffb"
                strokeWidth={4}
                vectorEffect="non-scaling-stroke"
              />
              {clippedLabel ? (
                <g transform={`translate(${labelOffsetX} ${labelOffsetY}) scale(1 ${aspectScale})`}>
                  <rect
                    x={0}
                    y={0}
                    width={labelWidth}
                    height={labelHeight}
                    rx={localFont * 0.28}
                    fill="rgba(4, 11, 16, 0.88)"
                    stroke="rgba(56, 224, 194, 0.55)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={labelPad}
                    y={localFont * 1.12}
                    fill="#eafffb"
                    fontSize={localFont}
                    fontWeight={600}
                    fontFamily="system-ui, -apple-system, Segoe UI, sans-serif"
                  >
                    {clippedLabel}
                  </text>
                </g>
              ) : null}
            </>
          ) : null}
        </svg>

        {src && activeHighlight ? (
          <span className="vhp-active-badge">
            {formatTimestamp(activeHighlight.start_sec)} · {activeHighlight.label}
          </span>
        ) : null}
      </div>

      {highlights.length > 0 ? (
        <div className="vhp-timeline" aria-label="Video highlights">
          {highlights.map((highlight, index) => (
            <button
              key={`${highlight.start_sec}-${highlight.end_sec}-${index}`}
              type="button"
              className={`vhp-chip${index === activeIndex ? " is-active" : ""}`}
              onClick={() => seekToHighlight(highlight)}
            >
              {highlight.thumbnail_url ? (
                <span className="vhp-thumb">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={highlight.thumbnail_url} alt="" loading="lazy" />
                </span>
              ) : (
                <span className="vhp-thumb vhp-thumb-empty" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
              )}
              <span className="vhp-chip-body">
                <span className="vhp-chip-time">
                  {formatTimestamp(highlight.start_sec)} – {formatTimestamp(highlight.end_sec)}
                </span>
                <span className="vhp-chip-label">{highlight.label}</span>
                {highlight.note ? <span className="vhp-chip-note">{highlight.note}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
