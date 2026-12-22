"use client";

import {
  Headphones,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { buildReadAloudChunks } from "@/lib/readAloud";
import { cn } from "@/lib/utils";

import { Button } from "./ui/button";

interface ArticleReadAloudProps {
  title: string;
  markdownBody: string;
}

interface CachedAudio {
  url: string;
}

const MIN_SPEED = 0.75;
const MAX_SPEED = 2;
const SPEED_STEP = 0.05;
const MIN_PITCH = -4;
const MAX_PITCH = 4;

function setPreservesPitch(audio: HTMLAudioElement) {
  const target = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  target.preservesPitch = true;
  target.webkitPreservesPitch = true;
  target.mozPreservesPitch = true;
}

function formatSpeed(value: number): string {
  return `${value.toFixed(2)}×`;
}

function formatPitch(value: number): string {
  return value > 0 ? `+${value} st` : `${value} st`;
}

/**
 * Read-aloud player for wiki articles: builds clean speech chunks from the
 * article markdown, synthesizes them through /api/voice/tts with next-chunk
 * prefetching, and offers instant client-side speed and pitch controls.
 */
export function ArticleReadAloud({
  title,
  markdownBody,
}: ArticleReadAloudProps) {
  const chunks = useMemo(
    () => buildReadAloudChunks(title, markdownBody),
    [title, markdownBody],
  );
  const total = chunks.length;

  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [chunkProgress, setChunkProgress] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [pitch, setPitch] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const chunksRef = useRef(chunks);
  const currentIndexRef = useRef(0);
  const isPlayingRef = useRef(false);
  const speedRef = useRef(1);
  const pitchRef = useRef(0);
  const playTokenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const cacheRef = useRef<Map<number, Promise<CachedAudio>>>(new Map());
  const urlsRef = useRef<Set<string>>(new Set());
  const loadedKeyRef = useRef<string | null>(null);

  const controlId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const speedId = `read-aloud-speed-${controlId}`;
  const pitchId = `read-aloud-pitch-${controlId}`;

  useEffect(() => {
    chunksRef.current = chunks;
  }, [chunks]);

  useEffect(() => {
    const urls = urlsRef.current;
    const cache = cacheRef.current;
    return () => {
      playTokenRef.current += 1;
      abortRef.current?.abort();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      cache.clear();
    };
  }, []);

  function updatePlaying(next: boolean) {
    isPlayingRef.current = next;
    setIsPlaying(next);
  }

  function updateCurrentIndex(next: number) {
    currentIndexRef.current = next;
    setCurrentIndex(next);
  }

  function revokeAndClearUrls() {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current.clear();
  }

  /** Aborts in-flight synthesis, revokes object URLs, and clears cached audio. */
  function clearAudioSession() {
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    loadedKeyRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
    }
    cacheRef.current.clear();
    revokeAndClearUrls();
  }

  function fetchChunkAudio(
    index: number,
    pitchValue: number,
    signal: AbortSignal,
  ): Promise<CachedAudio> {
    const chunk = chunksRef.current[index];
    if (!chunk) return Promise.reject(new Error("missing_chunk"));
    const payload: { text: string; pitch?: number } = { text: chunk.text };
    if (pitchValue !== 0) payload.pitch = pitchValue;
    return fetch("/api/voice/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error(`tts_http_${response.status}`);
      const blob = await response.blob();
      if (blob.size === 0) throw new Error("tts_empty_audio");
      const url = URL.createObjectURL(blob);
      if (signal.aborted) {
        URL.revokeObjectURL(url);
        throw new DOMException("Aborted", "AbortError");
      }
      urlsRef.current.add(url);
      return { url };
    });
  }

  function loadChunkAudio(
    index: number,
    pitchValue: number,
    signal: AbortSignal,
  ): Promise<CachedAudio> {
    const cached = cacheRef.current.get(index);
    if (cached) return cached;
    const pending = fetchChunkAudio(index, pitchValue, signal);
    cacheRef.current.set(index, pending);
    pending.catch(() => {
      if (cacheRef.current.get(index) === pending) {
        cacheRef.current.delete(index);
      }
    });
    return pending;
  }

  function prefetchNext(index: number, pitchValue: number, signal: AbortSignal) {
    const nextIndex = index + 1;
    if (nextIndex >= chunksRef.current.length || signal.aborted) return;
    void loadChunkAudio(nextIndex, pitchValue, signal).catch(() => {
      // Prefetch failures are non-fatal; playback retries when it reaches the chunk.
    });
  }

  async function startPlayback(
    index: number,
    pitchValue: number,
    speedValue: number,
  ) {
    if (index < 0 || index >= chunksRef.current.length) {
      updatePlaying(false);
      setIsBuffering(false);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;

    const token = playTokenRef.current + 1;
    playTokenRef.current = token;
    if (!abortRef.current || abortRef.current.signal.aborted) {
      abortRef.current = new AbortController();
    }
    const signal = abortRef.current.signal;

    audio.pause();
    loadedKeyRef.current = null;
    updateCurrentIndex(index);
    setChunkProgress(0);
    setError(null);
    setIsBuffering(true);
    updatePlaying(true);
    setPinned(true);

    try {
      const { url } = await loadChunkAudio(index, pitchValue, signal);
      if (signal.aborted || playTokenRef.current !== token) return;
      prefetchNext(index, pitchValue, signal);
      audio.src = url;
      setPreservesPitch(audio);
      audio.playbackRate = speedValue;
      loadedKeyRef.current = `${pitchValue}|${index}`;
      setIsBuffering(false);
      await audio.play();
      if (playTokenRef.current !== token) return;
      updatePlaying(true);
    } catch (caught) {
      if (signal.aborted || playTokenRef.current !== token) return;
      const name = caught instanceof Error ? caught.name : "";
      if (name === "AbortError") return;
      setIsBuffering(false);
      updatePlaying(false);
      loadedKeyRef.current = null;
      setError(
        name === "NotAllowedError"
          ? "Tap play to allow read-aloud audio."
          : "Read-aloud is unavailable right now. Please try again.",
      );
    }
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio || total === 0) return;

    if (isPlayingRef.current) {
      if (isBuffering) {
        playTokenRef.current += 1;
        updatePlaying(false);
        setIsBuffering(false);
      } else {
        audio.pause();
        updatePlaying(false);
      }
      return;
    }

    const key = `${pitchRef.current}|${currentIndexRef.current}`;
    if (loadedKeyRef.current === key && audio.getAttribute("src")) {
      setError(null);
      setPreservesPitch(audio);
      audio.playbackRate = speedRef.current;
      updatePlaying(true);
      setPinned(true);
      void audio.play().catch((caught) => {
        if (caught instanceof Error && caught.name === "AbortError") return;
        updatePlaying(false);
        setError("Tap play again to allow read-aloud audio.");
      });
      return;
    }

    if (!abortRef.current || abortRef.current.signal.aborted) {
      abortRef.current = new AbortController();
    }
    void startPlayback(
      currentIndexRef.current,
      pitchRef.current,
      speedRef.current,
    );
  }

  function stopPlayback() {
    playTokenRef.current += 1;
    clearAudioSession();
    updatePlaying(false);
    setIsBuffering(false);
    setError(null);
    setChunkProgress(0);
    updateCurrentIndex(0);
    setPinned(false);
  }

  function goToChunk(target: number) {
    if (total === 0) return;
    const clamped = Math.max(0, Math.min(total - 1, target));
    if (isPlayingRef.current) {
      void startPlayback(clamped, pitchRef.current, speedRef.current);
      return;
    }
    playTokenRef.current += 1;
    const audio = audioRef.current;
    if (audio) audio.pause();
    loadedKeyRef.current = null;
    updateCurrentIndex(clamped);
    setChunkProgress(0);
    setError(null);
    setIsBuffering(false);
  }

  function handleAudioEnded() {
    const nextIndex = currentIndexRef.current + 1;
    if (nextIndex >= chunksRef.current.length) {
      loadedKeyRef.current = null;
      updatePlaying(false);
      setIsBuffering(false);
      setChunkProgress(1);
      return;
    }
    void startPlayback(nextIndex, pitchRef.current, speedRef.current);
  }

  function handleTimeUpdate() {
    const audio = audioRef.current;
    if (!audio) return;
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    setChunkProgress(
      Math.min(1, Math.max(0, audio.currentTime / duration)),
    );
  }

  function handleAudioError() {
    const audio = audioRef.current;
    if (!audio || !loadedKeyRef.current) return;
    loadedKeyRef.current = null;
    updatePlaying(false);
    setIsBuffering(false);
    setError("Read-aloud audio could not be played. Please try again.");
  }

  function handleSpeedChange(next: number) {
    const clamped = Math.min(
      MAX_SPEED,
      Math.max(MIN_SPEED, Math.round(next * 100) / 100),
    );
    speedRef.current = clamped;
    setSpeed(clamped);
    const audio = audioRef.current;
    if (audio) {
      setPreservesPitch(audio);
      audio.playbackRate = clamped;
    }
  }

  function handlePitchChange(next: number) {
    const clamped = Math.max(
      MIN_PITCH,
      Math.min(MAX_PITCH, Math.round(next)),
    );
    if (clamped === pitchRef.current) return;
    const wasActive = isPlayingRef.current;
    pitchRef.current = clamped;
    setPitch(clamped);
    setError(null);
    clearAudioSession();
    setChunkProgress(0);
    if (wasActive) {
      void startPlayback(
        currentIndexRef.current,
        clamped,
        speedRef.current,
      );
    } else {
      playTokenRef.current += 1;
      setIsBuffering(false);
    }
  }

  function handleReset() {
    handleSpeedChange(1);
    handlePitchChange(0);
  }

  function handleClose() {
    stopPlayback();
    setExpanded(false);
  }

  if (total === 0) return null;

  const safeIndex = Math.min(Math.max(currentIndex, 0), total - 1);
  const activeChunk = chunks[safeIndex] ?? chunks[0];
  const previewText = activeChunk?.heading ?? activeChunk?.text ?? "";
  const progressPercent = Math.min(
    100,
    Math.max(0, ((safeIndex + chunkProgress) / total) * 100),
  );
  const showReset = speed !== 1 || pitch !== 0;
  const barIsFixed = pinned || isPlaying || isBuffering;

  return (
    <>
      <audio
        ref={audioRef}
        preload="auto"
        className="hidden"
        onEnded={handleAudioEnded}
        onTimeUpdate={handleTimeUpdate}
        onError={handleAudioError}
      />

      {!expanded ? (
        <div className="mt-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            className="gap-1.5 border-border bg-card text-heading shadow-xs hover:bg-secondary/60"
          >
            <Volume2 aria-hidden="true" />
            Listen
          </Button>
        </div>
      ) : (
        <div
          role="region"
          aria-label="Article read-aloud player"
          className={cn(
            "rounded-xl border border-border bg-card/95 p-3 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/90",
            barIsFixed
              ? "fixed inset-x-3 bottom-3 z-50 mx-auto max-w-3xl shadow-xl"
              : "relative mt-4",
          )}
        >
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Headphones className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-sm font-medium text-heading">
                  Read aloud
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  Chunk {safeIndex + 1} / {total}
                </span>
                {previewText ? (
                  <>
                    <span
                      className="text-xs text-muted-foreground"
                      aria-hidden="true"
                    >
                      ·
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                      title={activeChunk?.text}
                    >
                      {previewText}
                    </span>
                  </>
                ) : null}
              </div>
              <div
                className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-secondary"
                role="progressbar"
                aria-label="Read-aloud progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressPercent)}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={handleClose}
              aria-label="Close read-aloud player"
              title="Close"
              className="size-7 rounded-md text-muted-foreground hover:text-heading"
            >
              <X aria-hidden="true" />
            </Button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => goToChunk(safeIndex - 1)}
                disabled={safeIndex <= 0}
                aria-label="Previous chunk"
                title="Previous chunk"
                className="size-8 rounded-full text-muted-foreground hover:text-heading"
              >
                <SkipBack aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause" : "Play"}
                title={isPlaying ? "Pause" : "Play"}
                className="size-9 rounded-full bg-primary text-primary-foreground shadow-xs hover:bg-primary/90"
              >
                {isBuffering && isPlaying ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : isPlaying ? (
                  <Pause aria-hidden="true" />
                ) : (
                  <Play aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={stopPlayback}
                aria-label="Stop"
                title="Stop"
                className="size-8 rounded-full text-muted-foreground hover:text-heading"
              >
                <Square aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => goToChunk(safeIndex + 1)}
                disabled={safeIndex >= total - 1}
                aria-label="Next chunk"
                title="Next chunk"
                className="size-8 rounded-full text-muted-foreground hover:text-heading"
              >
                <SkipForward aria-hidden="true" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor={speedId}
                  className="text-xs font-medium text-muted-foreground"
                >
                  Speed
                </label>
                <input
                  id={speedId}
                  type="range"
                  min={MIN_SPEED}
                  max={MAX_SPEED}
                  step={SPEED_STEP}
                  value={speed}
                  onChange={(event) =>
                    handleSpeedChange(Number(event.target.value))
                  }
                  aria-label="Playback speed"
                  className="h-1.5 w-24 cursor-pointer accent-primary"
                />
                <span className="w-12 text-xs font-medium text-heading tabular-nums">
                  {formatSpeed(speed)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor={pitchId}
                  className="text-xs font-medium text-muted-foreground"
                >
                  Pitch
                </label>
                <input
                  id={pitchId}
                  type="range"
                  min={MIN_PITCH}
                  max={MAX_PITCH}
                  step={1}
                  value={pitch}
                  onChange={(event) =>
                    handlePitchChange(Number(event.target.value))
                  }
                  aria-label="Voice pitch in semitones"
                  className="h-1.5 w-20 cursor-pointer accent-primary"
                />
                <span className="w-12 text-xs font-medium text-heading tabular-nums">
                  {formatPitch(pitch)}
                </span>
              </div>

              {showReset ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleReset}
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-heading"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  Reset
                </Button>
              ) : null}
            </div>
          </div>

          {error ? (
            <p className="mt-2 text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </>
  );
}
