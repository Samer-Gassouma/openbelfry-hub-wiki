"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  ExternalLink,
  FileText,
  Mic,
  MicOff,
  Phone,
  RotateCcw,
  SendHorizontal,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import type { ChatHistoryItem, ChatResponseBody, ChatSource } from "@/lib/chat-grounding";
import { cn } from "@/lib/utils";
import { splitTextForStreamingTts } from "@/lib/voice-utils";

import { CallModeOverlay, type VoiceUiState } from "./CallModeOverlay";
import { GuideAvatar, type GuideAvatarState } from "./GuideAvatar";

const STARTER_QUESTIONS = [
  "When is Valley of the Commons 2027?",
  "How do I use the espresso machine?",
  "What are the quiet coworking rules?",
];

const RECORDER_MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
const STORAGE_KEY = "votc_wiki_chat_v1";
const MAX_STORED_MESSAGES = 50;
const STT_EMPTY_NOTE = "Didn't catch that — tap mic and try again";

// Hands-free voice mode / Call Mode voice activity detection tuning.
const VAD_SPEECH_THRESHOLD = 0.045;
// Higher threshold while the guide is speaking to avoid echo false positives.
const VAD_BARGE_IN_THRESHOLD = 0.09;
const VAD_MIN_SPEECH_MS = 200;
const VAD_SILENCE_MS = 900;
const VAD_MAX_TURN_MS = 20_000;
// Pipelined sentence-by-sentence TTS: keep at most this many fetches in flight.
const TTS_PREFETCH_CONCURRENCY = 3;
const INTERRUPTED_VISIBLE_MS = 1200;

interface TtsChunkPayload {
  arrayBuffer: ArrayBuffer;
  contentType: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  grounded?: boolean;
  sources?: ChatSource[];
  transcript?: string;
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function historyFromMessages(messages: ChatMessage[]): ChatHistoryItem[] {
  return messages
    .filter((message) => message.content.trim().length > 0)
    .slice(-8)
    .map((message) => ({ role: message.role, content: message.content }));
}

function isStoredSource(value: unknown): value is ChatSource {
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (typeof record.title !== "string" || typeof record.url !== "string") return false;
  if (record.kind !== "wiki" && record.kind !== "website") return false;
  if (record.slug !== undefined && typeof record.slug !== "string") return false;
  return true;
}

function isStoredMessage(value: unknown): value is ChatMessage {
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return false;
  if (record.role !== "user" && record.role !== "assistant") return false;
  if (typeof record.content !== "string") return false;
  if (record.grounded !== undefined && typeof record.grounded !== "boolean") return false;
  if (record.transcript !== undefined && typeof record.transcript !== "string") return false;
  if (record.sources !== undefined) {
    if (!Array.isArray(record.sources) || !record.sources.every(isStoredSource)) return false;
  }
  return true;
}

function parseStoredMessages(raw: string | null): ChatMessage[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: ChatMessage[] = [];
    for (const item of parsed) {
      if (!isStoredMessage(item)) continue;
      const message: ChatMessage = {
        id: item.id,
        role: item.role,
        content: item.content,
      };
      if (item.grounded !== undefined) message.grounded = item.grounded;
      if (item.transcript !== undefined) message.transcript = item.transcript;
      if (item.sources !== undefined) {
        message.sources = item.sources.map((source) => ({
          title: source.title,
          url: source.url,
          kind: source.kind,
          ...(source.slug !== undefined ? { slug: source.slug } : {}),
        }));
      }
      valid.push(message);
    }
    return valid.slice(-MAX_STORED_MESSAGES);
  } catch {
    return [];
  }
}

function extensionForMime(mimeType: string): string {
  const mime = mimeType.toLowerCase();
  if (mime.includes("mp4")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return "webm";
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/** Computes normalized RMS amplitude (0..1) from an AnalyserNode's time-domain data. */
function readRmsLevel(analyser: AnalyserNode): number {
  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  let sum = 0;
  for (let index = 0; index < data.length; index += 1) {
    const sample = ((data[index] ?? 128) - 128) / 128;
    sum += sample * sample;
  }
  const rms = Math.sqrt(sum / data.length);
  const boosted = rms * 4;
  if (boosted < 0.02) return 0;
  return Math.min(1, boosted);
}

/** Computes raw normalized RMS amplitude (0..1) for VAD thresholding. */
function readRawRms(analyser: AnalyserNode): number {
  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  let sum = 0;
  for (let index = 0; index < data.length; index += 1) {
    const sample = ((data[index] ?? 128) - 128) / 128;
    sum += sample * sample;
  }
  return Math.sqrt(sum / data.length);
}

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  if (typeof MediaRecorder.isTypeSupported !== "function") return undefined;
  return RECORDER_MIME_CANDIDATES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

/**
 * Floating grounded English text + voice chat widget with realistic 3D Guide
 * Avatar, backend Faster-Whisper STT / Piper TTS, Web Audio lip-sync, persisted
 * conversation memory, and a full-screen Call Mode.
 */
export function WikiChatWidget() {
  const [open, setOpen] = useState(false);
  const [callMode, setCallMode] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [muted, setMuted] = useState(false);
  const [micPaused, setMicPaused] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listeningMode, setListeningMode] = useState<"idle" | "recording">("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);

  const messagesRef = useRef<ChatMessage[]>([]);
  const ttsEnabledRef = useRef(true);
  const mutedRef = useRef(false);
  const micPausedRef = useRef(false);
  const callModeRef = useRef(false);
  const voiceModeRef = useRef(false);
  const loadingRef = useRef(false);
  const speakingIdRef = useRef<string | null>(null);
  const listeningModeRef = useRef<"idle" | "recording">("idle");
  const abortControllerRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const playbackStopRef = useRef<(() => void) | null>(null);
  const interruptedTimerRef = useRef<number | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsUrlRef = useRef<string | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const speechGenerationRef = useRef(0);

  // Persistent microphone session + always-on VAD state (voice mode and Call Mode).
  const callStreamRef = useRef<MediaStream | null>(null);
  const callMicSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const callAnalyserRef = useRef<AnalyserNode | null>(null);
  const vadRafRef = useRef<number | null>(null);
  const vadActiveRef = useRef(false);
  const vadFinalizingRef = useRef(false);
  const vadRecorderRef = useRef<MediaRecorder | null>(null);
  const vadChunksRef = useRef<BlobPart[]>([]);
  const vadSpeechDetectedRef = useRef(false);
  const vadSpeechAccumMsRef = useRef(0);
  const vadSilenceAccumMsRef = useRef(0);
  const vadTurnStartRef = useRef(0);
  const vadTurnIdRef = useRef(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Hydrate persisted conversation once on mount (client-only, SSR-safe).
  useEffect(() => {
    let stored: ChatMessage[] = [];
    try {
      stored = parseStoredMessages(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      stored = [];
    }
    if (stored.length > 0) {
      messagesRef.current = stored;
      setMessages(stored);
    }
    setHydrated(true);
  }, []);

  // Persist changes only after hydration so mount never wipes stored messages.
  useEffect(() => {
    if (!hydrated) return;
    try {
      if (messages.length === 0) {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)),
        );
      }
    } catch {
      // Ignore unavailable storage / quota errors.
    }
  }, [messages, hydrated]);

  useEffect(() => {
    ttsEnabledRef.current = ttsEnabled;
  }, [ttsEnabled]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    micPausedRef.current = micPaused;
  }, [micPaused]);

  useEffect(() => {
    callModeRef.current = callMode;
  }, [callMode]);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Auto-scroll to the newest message.
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [messages, loading, error, voiceNotice, open]);

  // Live recording timer.
  useEffect(() => {
    if (listeningMode !== "recording") {
      setRecordingSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordingSeconds((seconds) => seconds + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [listeningMode]);

  // Clean up all audio, mic, and object URLs on unmount.
  useEffect(() => {
    return () => {
      speechGenerationRef.current += 1;
      abortControllerRef.current?.abort();
      sttAbortRef.current?.abort();
      ttsAbortRef.current?.abort();
      if (interruptedTimerRef.current !== null) {
        window.clearTimeout(interruptedTimerRef.current);
        interruptedTimerRef.current = null;
      }
      stopPlaybackNodes();
      // Inline persistent mic/VAD cleanup to avoid state updates during unmount.
      if (vadRafRef.current !== null) {
        cancelAnimationFrame(vadRafRef.current);
        vadRafRef.current = null;
      }
      vadActiveRef.current = false;
      vadFinalizingRef.current = false;
      vadTurnIdRef.current += 1;
      const vadRecorder = vadRecorderRef.current;
      vadRecorderRef.current = null;
      if (vadRecorder) {
        vadRecorder.ondataavailable = null;
        vadRecorder.onstop = null;
        vadRecorder.onerror = null;
        if (vadRecorder.state !== "inactive") {
          try {
            vadRecorder.stop();
          } catch {
            // Ignore shutdown errors.
          }
        }
      }
      if (callMicSourceRef.current) {
        try {
          callMicSourceRef.current.disconnect();
        } catch {
          // Ignore disconnect errors during shutdown.
        }
        callMicSourceRef.current = null;
      }
      callAnalyserRef.current = null;
      callStreamRef.current?.getTracks().forEach((track) => track.stop());
      callStreamRef.current = null;
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  function appendMessage(message: ChatMessage) {
    const next = [...messagesRef.current, message];
    messagesRef.current = next;
    setMessages(next);
  }

  /** Stops the current Web Audio source or fallback element and resets audio nodes. */
  function stopPlaybackNodes() {
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    const source = playbackSourceRef.current;
    playbackSourceRef.current = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ignore stop errors (already ended or never started).
      }
      try {
        source.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
    if (playbackAnalyserRef.current) {
      try {
        playbackAnalyserRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
    const audio = audioElRef.current;
    audioElRef.current = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
        // Ignore pause errors.
      }
    }
    if (ttsUrlRef.current) {
      URL.revokeObjectURL(ttsUrlRef.current);
      ttsUrlRef.current = null;
    }
    const stopPlayback = playbackStopRef.current;
    playbackStopRef.current = null;
    if (stopPlayback) stopPlayback();
  }

  function updateSpeakingId(value: string | null) {
    speakingIdRef.current = value;
    setSpeakingId(value);
  }

  function updateListeningMode(mode: "idle" | "recording") {
    listeningModeRef.current = mode;
    setListeningMode(mode);
  }

  function ensureAudioContext(): AudioContext | null {
    if (audioCtxRef.current) return audioCtxRef.current;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      audioCtxRef.current = ctx;
      return ctx;
    } catch {
      return null;
    }
  }

  /**
   * Must be called SYNCHRONOUSLY at the top of user gesture handlers so Chrome
   * grants the autoplay gesture token to the shared AudioContext.
   */
  function unlockAudio(): AudioContext | null {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function ensurePlaybackAnalyser(ctx: AudioContext): AnalyserNode {
    if (!playbackAnalyserRef.current) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.45;
      playbackAnalyserRef.current = analyser;
    }
    return playbackAnalyserRef.current;
  }

  function stopSpeaking() {
    speechGenerationRef.current += 1;
    const controller = ttsAbortRef.current;
    ttsAbortRef.current = null;
    controller?.abort();
    stopPlaybackNodes();
    updateSpeakingId(null);
    if (listeningModeRef.current !== "recording") {
      setAudioLevel(0);
    }
  }

  function markInterrupted() {
    setInterrupted(true);
    if (interruptedTimerRef.current !== null) {
      window.clearTimeout(interruptedTimerRef.current);
    }
    interruptedTimerRef.current = window.setTimeout(() => {
      interruptedTimerRef.current = null;
      setInterrupted(false);
    }, INTERRUPTED_VISIBLE_MS);
  }

  function clearInterrupted() {
    if (interruptedTimerRef.current !== null) {
      window.clearTimeout(interruptedTimerRef.current);
      interruptedTimerRef.current = null;
    }
    setInterrupted(false);
  }

  /** Immediately stops assistant speech and flashes the Interrupted state. */
  function interruptAssistantForBargeIn() {
    stopSpeaking();
    markInterrupted();
  }

  function isVoiceSessionActive(): boolean {
    return callModeRef.current || voiceModeRef.current;
  }

  /** Updates mic mute state, toggles track capture, and stops/starts the VAD monitor. */
  function applyMicPaused(next: boolean) {
    micPausedRef.current = next;
    setMicPaused(next);
    const stream = callStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.enabled = !next;
        } catch {
          // Ignore track toggle errors.
        }
      });
    }
    if (next) {
      stopVadMonitor();
    } else if (isVoiceSessionActive() && stream) {
      startVadMonitor();
    }
  }

  /** Stops only the active user utterance recorder (invalidating its callbacks). */
  function discardVadTurn() {
    vadTurnIdRef.current += 1;
    vadActiveRef.current = false;
    vadFinalizingRef.current = false;
    vadSpeechDetectedRef.current = false;
    vadSpeechAccumMsRef.current = 0;
    vadSilenceAccumMsRef.current = 0;
    const recorder = vadRecorderRef.current;
    vadRecorderRef.current = null;
    vadChunksRef.current = [];
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors when discarding a VAD turn.
        }
      }
    }
    if (listeningModeRef.current !== "idle") updateListeningMode("idle");
    if (speakingIdRef.current === null) setAudioLevel(0);
  }

  /** Stops the VAD monitor loop and discards any in-progress user utterance. */
  function stopVadMonitor() {
    if (vadRafRef.current !== null) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }
    discardVadTurn();
  }

  /** Starts recording one user utterance on the persistent mic stream. */
  function startVadTurn() {
    const stream = callStreamRef.current;
    if (!stream) return;
    if (typeof MediaRecorder === "undefined") {
      setVoiceNotice("Hands-free recording is not supported in this browser.");
      return;
    }
    if (vadActiveRef.current || vadFinalizingRef.current) return;

    let recorder: MediaRecorder;
    try {
      const mimeType = pickRecorderMimeType();
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch {
      setVoiceNotice("Hands-free listening could not start. Tap the mic to retry.");
      return;
    }

    const chunks: BlobPart[] = [];
    vadChunksRef.current = chunks;
    vadRecorderRef.current = recorder;
    vadSpeechDetectedRef.current = true;
    vadSilenceAccumMsRef.current = 0;
    vadFinalizingRef.current = false;
    const turnId = vadTurnIdRef.current + 1;
    vadTurnIdRef.current = turnId;
    vadTurnStartRef.current = performance.now();
    vadActiveRef.current = true;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      if (turnId !== vadTurnIdRef.current) return;
      discardVadTurn();
    };
    recorder.onstop = () => {
      if (turnId !== vadTurnIdRef.current) return;
      const speechDetected = vadSpeechDetectedRef.current;
      vadFinalizingRef.current = false;
      vadActiveRef.current = false;
      if (vadRecorderRef.current === recorder) vadRecorderRef.current = null;
      vadChunksRef.current = [];
      updateListeningMode("idle");
      if (speakingIdRef.current === null) setAudioLevel(0);
      if (!speechDetected) return;
      const mime = recorder.mimeType || pickRecorderMimeType() || "audio/webm";
      const blob = new Blob(chunks, { type: mime });
      if (blob.size === 0) return;
      void transcribeAndAsk(blob);
    };

    try {
      recorder.start(250);
    } catch {
      vadActiveRef.current = false;
      vadRecorderRef.current = null;
      vadChunksRef.current = [];
      setVoiceNotice("Hands-free listening could not start. Tap the mic to retry.");
      return;
    }
    updateListeningMode("recording");
  }

  /** Stops the active user utterance and optionally sends it to STT. */
  function finishVadTurn(send: boolean) {
    const recorder = vadRecorderRef.current;
    if (!recorder || !vadActiveRef.current) return;
    if (!send) {
      discardVadTurn();
      return;
    }
    vadActiveRef.current = false;
    vadFinalizingRef.current = true;
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        vadFinalizingRef.current = false;
        discardVadTurn();
      }
    } else {
      vadFinalizingRef.current = false;
      discardVadTurn();
    }
  }

  /**
   * Persistent VAD monitor. Runs whenever voice mode or Call Mode is active —
   * including while the guide is speaking, so user speech triggers barge-in.
   */
  function startVadMonitor() {
    if (!isVoiceSessionActive()) return;
    if (micPausedRef.current) return;
    if (!callStreamRef.current || !callAnalyserRef.current) return;
    if (vadRafRef.current !== null) return;

    let lastTs = performance.now();
    let lastLevelUpdate = 0;
    const loop = (now: number) => {
      if (!isVoiceSessionActive() || micPausedRef.current) {
        vadRafRef.current = null;
        return;
      }
      vadRafRef.current = requestAnimationFrame(loop);
      const analyser = callAnalyserRef.current;
      if (!analyser) return;
      const dt = Math.min(250, Math.max(0, now - lastTs));
      lastTs = now;
      const speakingNow = speakingIdRef.current !== null;
      const thinkingNow = loadingRef.current;

      if (vadActiveRef.current) {
        // Recording the user's utterance: track level and detect trailing silence.
        const rms = readRawRms(analyser);
        if (now - lastLevelUpdate >= 50) {
          lastLevelUpdate = now;
          setAudioLevel(readRmsLevel(analyser));
        }
        if (rms >= VAD_SPEECH_THRESHOLD) {
          vadSpeechDetectedRef.current = true;
          vadSilenceAccumMsRef.current = 0;
        } else {
          vadSilenceAccumMsRef.current += dt;
          if (
            now - vadTurnStartRef.current >= 250 &&
            vadSilenceAccumMsRef.current >= VAD_SILENCE_MS
          ) {
            finishVadTurn(true);
            return;
          }
        }
        if (now - vadTurnStartRef.current >= VAD_MAX_TURN_MS) {
          finishVadTurn(vadSpeechDetectedRef.current);
        }
        return;
      }
      if (vadFinalizingRef.current) return;

      if (thinkingNow) {
        // Ignore speech while the answer is being fetched.
        vadSpeechAccumMsRef.current = 0;
        vadSilenceAccumMsRef.current = 0;
        if (now - lastLevelUpdate >= 50) {
          lastLevelUpdate = now;
          setAudioLevel(readRmsLevel(analyser));
        }
        return;
      }

      const threshold = speakingNow ? VAD_BARGE_IN_THRESHOLD : VAD_SPEECH_THRESHOLD;
      const rms = readRawRms(analyser);
      if (!speakingNow && now - lastLevelUpdate >= 50) {
        lastLevelUpdate = now;
        setAudioLevel(readRmsLevel(analyser));
      }
      if (rms >= threshold) {
        vadSpeechAccumMsRef.current += dt;
        if (vadSpeechAccumMsRef.current >= VAD_MIN_SPEECH_MS) {
          vadSpeechAccumMsRef.current = 0;
          if (speakingNow) {
            interruptAssistantForBargeIn();
          }
          startVadTurn();
          return;
        }
      } else {
        vadSpeechAccumMsRef.current = 0;
      }
    };
    vadRafRef.current = requestAnimationFrame(loop);
  }

  /** Closes the persistent microphone stream and stops all VAD work. */
  function stopCallSession() {
    stopVadMonitor();
    if (callMicSourceRef.current) {
      try {
        callMicSourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors during shutdown.
      }
      callMicSourceRef.current = null;
    }
    callAnalyserRef.current = null;
    const stream = callStreamRef.current;
    callStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors.
        }
      });
    }
  }

  /**
   * Opens the persistent microphone once with echo cancellation / noise
   * suppression / auto gain, and starts always-on VAD. Used by both the chat
   * panel voice mode and full-screen Call Mode.
   */
  async function startVoiceSession() {
    if (!isVoiceSessionActive()) return;
    if (callStreamRef.current) {
      if (micPausedRef.current) {
        callStreamRef.current.getTracks().forEach((track) => {
          try {
            track.enabled = false;
          } catch {
            // Ignore track toggle errors.
          }
        });
      } else {
        startVadMonitor();
      }
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setVoiceNotice(
        "Microphone is unavailable in this browser. Switch to Text chat to type your question.",
      );
      if (!callModeRef.current) {
        voiceModeRef.current = false;
        setVoiceMode(false);
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!isVoiceSessionActive() || callStreamRef.current) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore stop errors.
          }
        });
        return;
      }
      if (micPausedRef.current) {
        stream.getTracks().forEach((track) => {
          try {
            track.enabled = false;
          } catch {
            // Ignore track toggle errors.
          }
        });
      }
      callStreamRef.current = stream;
      const ctx = ensureAudioContext();
      if (ctx) {
        try {
          if (ctx.state === "suspended") await ctx.resume();
        } catch {
          // Ignore resume errors; MediaRecorder can still capture the stream.
        }
        try {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.4;
          const source = ctx.createMediaStreamSource(stream);
          source.connect(analyser);
          callAnalyserRef.current = analyser;
          callMicSourceRef.current = source;
        } catch {
          callAnalyserRef.current = null;
        }
      }
      if (!micPausedRef.current) startVadMonitor();
    } catch {
      if (isVoiceSessionActive()) {
        setVoiceNotice(
          "Microphone access is unavailable. Allow microphone access or switch to Text chat.",
        );
      }
      if (!callModeRef.current) {
        voiceModeRef.current = false;
        setVoiceMode(false);
      }
    }
  }

  /** Center mic button in Call Mode: interrupt, finish utterance, or resume. */
  function handleCallMicTap() {
    unlockAudio();
    if (speakingIdRef.current !== null) {
      stopSpeaking();
      startVadMonitor();
      return;
    }
    if (loadingRef.current) return;
    if (micPausedRef.current) {
      applyMicPaused(false);
      if (!callStreamRef.current) void startVoiceSession();
      return;
    }
    if (!callStreamRef.current) {
      void startVoiceSession();
      return;
    }
    if (vadActiveRef.current) {
      if (vadSpeechDetectedRef.current) {
        finishVadTurn(true);
      } else {
        discardVadTurn();
      }
      startVadMonitor();
      return;
    }
    startVadMonitor();
  }

  /** Mutes/unmutes the persistent microphone without closing the media stream. */
  function toggleCallMicPause() {
    unlockAudio();
    const next = !micPausedRef.current;
    applyMicPaused(next);
    if (!next) {
      if (!callStreamRef.current) {
        if (isVoiceSessionActive()) void startVoiceSession();
      } else {
        startVadMonitor();
      }
    }
  }

  /** Chat panel mic button: start hands-free voice mode or toggle mic mute. */
  function handleChatMicToggle() {
    unlockAudio();
    setError(null);
    setVoiceNotice(null);
    if (voiceModeRef.current) {
      toggleCallMicPause();
      return;
    }
    voiceModeRef.current = true;
    setVoiceMode(true);
    micPausedRef.current = false;
    setMicPaused(false);
    void startVoiceSession();
  }

  async function fetchTtsChunk(text: string, signal: AbortSignal): Promise<TtsChunkPayload> {
    const response = await fetch("/api/voice/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw new Error(`tts_http_${response.status}`);
    const contentType = response.headers.get("content-type") || "audio/mpeg";
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0) throw new Error("tts_empty_audio");
    return { arrayBuffer, contentType };
  }

  /** Plays one TTS chunk via Web Audio (or an <audio> fallback) until it ends or is interrupted. */
  function playAudioPayload(
    payload: TtsChunkPayload,
    generation: number,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      let currentSource: AudioBufferSourceNode | null = null;
      let currentElement: HTMLAudioElement | null = null;
      let currentUrl: string | null = null;

      const cleanupOwn = () => {
        if (playbackRafRef.current !== null) {
          cancelAnimationFrame(playbackRafRef.current);
          playbackRafRef.current = null;
        }
        if (currentSource) {
          if (playbackSourceRef.current === currentSource) {
            playbackSourceRef.current = null;
          }
          currentSource.onended = null;
          try {
            currentSource.stop();
          } catch {
            // Ignore stop errors (already ended or never started).
          }
          try {
            currentSource.disconnect();
          } catch {
            // Ignore disconnect errors.
          }
          currentSource = null;
        }
        if (playbackAnalyserRef.current) {
          try {
            playbackAnalyserRef.current.disconnect();
          } catch {
            // Ignore disconnect errors.
          }
        }
        if (currentElement) {
          if (audioElRef.current === currentElement) audioElRef.current = null;
          currentElement.onended = null;
          currentElement.onerror = null;
          try {
            currentElement.pause();
          } catch {
            // Ignore pause errors.
          }
          currentElement = null;
        }
        if (currentUrl) {
          if (ttsUrlRef.current === currentUrl) ttsUrlRef.current = null;
          URL.revokeObjectURL(currentUrl);
          currentUrl = null;
        }
      };

      let stop: () => void = () => {};
      const onAbort = () => stop();
      const detachAbort = () => signal.removeEventListener("abort", onAbort);
      const settle = () => {
        if (settled) return;
        settled = true;
        detachAbort();
        if (playbackStopRef.current === stop) playbackStopRef.current = null;
        resolve();
      };
      stop = () => {
        cleanupOwn();
        settle();
      };
      playbackStopRef.current = stop;
      if (signal.aborted) {
        stop();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });

      const finish = () => {
        cleanupOwn();
        settle();
      };

      const start = async () => {
        const ctx = ensureAudioContext();
        if (ctx) {
          try {
            if (ctx.state === "suspended") await ctx.resume();
          } catch {
            // Fall through to the HTMLAudioElement path below.
          }
        }
        if (settled || speechGenerationRef.current !== generation || signal.aborted) {
          if (!settled) stop();
          return;
        }

        if (ctx && ctx.state === "running" && typeof ctx.decodeAudioData === "function") {
          try {
            const audioBuffer = await ctx.decodeAudioData(payload.arrayBuffer.slice(0));
            if (settled || speechGenerationRef.current !== generation || signal.aborted) {
              if (!settled) stop();
              return;
            }
            const analyser = ensurePlaybackAnalyser(ctx);
            const source = ctx.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(analyser);
            analyser.connect(ctx.destination);
            playbackSourceRef.current = source;
            currentSource = source;
            source.onended = () => {
              if (settled || currentSource !== source) return;
              finish();
            };
            let lastUpdate = 0;
            const loop = (now: number) => {
              if (settled || speechGenerationRef.current !== generation) return;
              if (now - lastUpdate >= 40) {
                lastUpdate = now;
                setAudioLevel(readRmsLevel(analyser));
              }
              playbackRafRef.current = requestAnimationFrame(loop);
            };
            playbackRafRef.current = requestAnimationFrame(loop);
            source.start(0);
            return;
          } catch {
            cleanupOwn();
            if (settled || speechGenerationRef.current !== generation || signal.aborted) {
              if (!settled) stop();
              return;
            }
          }
        }

        const url = URL.createObjectURL(
          new Blob([payload.arrayBuffer], { type: payload.contentType }),
        );
        currentUrl = url;
        ttsUrlRef.current = url;
        const element = new Audio(url);
        element.preload = "auto";
        audioElRef.current = element;
        currentElement = element;
        element.onended = () => finish();
        element.onerror = () => finish();
        try {
          await element.play();
        } catch (caught) {
          if (settled) return;
          const name = caught instanceof Error ? caught.name : "";
          setVoiceNotice(
            name === "NotAllowedError"
              ? "Sound was blocked by your browser. Tap once on the page, then tap the speaker icon to hear this answer."
              : "Spoken audio is unavailable right now. Please try again.",
          );
          finish();
        }
      };
      void start();
    });
  }

  /**
   * Pipelined sentence-by-sentence TTS: chunk 0 is fetched immediately while
   * later chunks prefetch concurrently (max 3 in flight), and each chunk plays
   * as soon as it arrives. One AbortController per turn cancels all in-flight
   * requests and queued/playing audio on any interrupt.
   */
  async function speak(rawText: string, messageId: string) {
    const text = rawText.trim();
    if (!text) return;
    if (speakingIdRef.current === messageId) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    const chunks = splitTextForStreamingTts(text);
    if (chunks.length === 0) return;

    const generation = speechGenerationRef.current + 1;
    speechGenerationRef.current = generation;
    const controller = new AbortController();
    ttsAbortRef.current = controller;
    updateSpeakingId(messageId);
    setVoiceNotice(null);
    clearInterrupted();

    const chunkPromises: Array<Promise<TtsChunkPayload | null> | undefined> = [];
    let nextToStart = 0;
    let inFlight = 0;
    let pump: () => void = () => {};
    const startFetch = (index: number): Promise<TtsChunkPayload | null> => {
      const chunkText = chunks[index] ?? "";
      if (!chunkText) return Promise.resolve(null);
      inFlight += 1;
      return fetchTtsChunk(chunkText, controller.signal)
        .catch(() => null)
        .finally(() => {
          inFlight -= 1;
          pump();
        });
    };
    pump = () => {
      if (controller.signal.aborted || speechGenerationRef.current !== generation) return;
      while (nextToStart < chunks.length && inFlight < TTS_PREFETCH_CONCURRENCY) {
        const index = nextToStart;
        nextToStart += 1;
        chunkPromises[index] = startFetch(index);
      }
    };
    pump();

    let failed = false;
    try {
      for (let index = 0; index < chunks.length; index += 1) {
        if (controller.signal.aborted || speechGenerationRef.current !== generation) return;
        let pending = chunkPromises[index];
        if (!pending) {
          chunkPromises[index] = startFetch(index);
          pending = chunkPromises[index];
        }
        const payload = await pending;
        if (controller.signal.aborted || speechGenerationRef.current !== generation) return;
        if (!payload) {
          failed = true;
          break;
        }
        await playAudioPayload(payload, generation, controller.signal);
        if (controller.signal.aborted || speechGenerationRef.current !== generation) return;
      }
    } finally {
      if (speechGenerationRef.current === generation && !controller.signal.aborted) {
        if (ttsAbortRef.current === controller) ttsAbortRef.current = null;
        updateSpeakingId(null);
        setAudioLevel(0);
        if (failed) {
          setVoiceNotice("Spoken audio is unavailable right now. Please try again.");
        }
        startVadMonitor();
      }
    }
  }

  async function transcribeAndAsk(blob: Blob) {
    if (loadingRef.current) return;
    stopSpeaking();
    setError(null);
    setVoiceNotice(null);
    loadingRef.current = true;
    setLoading(true);
    const controller = new AbortController();
    sttAbortRef.current = controller;
    let transcript = "";

    try {
      const form = new FormData();
      const mimeType = blob.type || "audio/webm";
      form.append(
        "audio",
        new File([blob], `question.${extensionForMime(mimeType)}`, { type: mimeType }),
      );
      const response = await fetch("/api/voice/stt", {
        method: "POST",
        body: form,
        cache: "no-store",
        signal: controller.signal,
      });
      const data = (await response.json()) as { text?: unknown; message?: unknown };
      if (!response.ok || typeof data.text !== "string") {
        throw new Error(
          typeof data.message === "string" && data.message.trim()
            ? data.message.trim()
            : "Could not process your voice question. Please try again.",
        );
      }
      transcript = data.text.trim();
      if (!transcript) {
        setVoiceNotice(STT_EMPTY_NOTE);
        return;
      }
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(
          caught instanceof Error && caught.message
            ? caught.message
            : "Voice input is unavailable right now. Please try again.",
        );
      }
      return;
    } finally {
      if (sttAbortRef.current === controller) {
        sttAbortRef.current = null;
        loadingRef.current = false;
        setLoading(false);
        if (!transcript && isVoiceSessionActive()) {
          // Empty or failed STT: resume hands-free listening.
          startVadMonitor();
        }
      }
    }

    if (controller.signal.aborted) return;
    // Append the user's message and start /api/chat immediately so Call Mode
    // shows YOU: "<transcript>" + "Guide is thinking..." while the answer loads.
    await submitQuestion(transcript, { mode: isVoiceSessionActive() ? "voice" : "text" });
  }

  async function submitQuestion(
    rawQuestion: string,
    options?: { mode?: "text" | "voice" },
  ) {
    const question = rawQuestion.trim();
    if (!question || loadingRef.current) return;
    stopSpeaking();
    setError(null);
    setVoiceNotice(null);
    const history = historyFromMessages(messagesRef.current);
    const userMessage: ChatMessage = { id: newId(), role: "user", content: question };
    appendMessage(userMessage);
    setInput("");
    loadingRef.current = true;
    setLoading(true);
    const mode = options?.mode ?? (isVoiceSessionActive() ? "voice" : "text");

    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: question, history, mode }),
        signal: controller.signal,
      });
      const data = (await response.json()) as Partial<ChatResponseBody> & {
        message?: string;
      };
      if (!response.ok || typeof data.answer !== "string") {
        throw new Error(
          typeof data.message === "string" && data.message.trim()
            ? data.message.trim()
            : "Chat is unavailable right now. Please try again.",
        );
      }
      const assistantId = newId();
      const assistantMessage: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: data.answer,
        grounded: data.grounded === true,
        sources: Array.isArray(data.sources) ? data.sources : [],
      };
      appendMessage(assistantMessage);
      const shouldSpeak = callModeRef.current ? !mutedRef.current : ttsEnabledRef.current;
      if (shouldSpeak) {
        void speak(data.answer, assistantId);
      }
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : "Chat is unavailable right now. Please try again.",
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        loadingRef.current = false;
        setLoading(false);
        startVadMonitor();
      }
    }
  }

  function toggleTts() {
    unlockAudio();
    const next = !ttsEnabledRef.current;
    ttsEnabledRef.current = next;
    setTtsEnabled(next);
    if (!next) stopSpeaking();
  }

  function toggleMute() {
    unlockAudio();
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) {
      stopSpeaking();
      startVadMonitor();
    }
  }

  function startCall() {
    unlockAudio();
    setError(null);
    setVoiceNotice(null);
    stopSpeaking();
    clearInterrupted();
    stopCallSession();
    voiceModeRef.current = false;
    setVoiceMode(false);
    micPausedRef.current = false;
    setMicPaused(false);
    callModeRef.current = true;
    setCallMode(true);
    void startVoiceSession();
  }

  function endCall() {
    stopSpeaking();
    clearInterrupted();
    stopCallSession();
    callModeRef.current = false;
    setCallMode(false);
    voiceModeRef.current = false;
    setVoiceMode(false);
    micPausedRef.current = false;
    setMicPaused(false);
    setVoiceNotice(null);
  }

  function switchToText() {
    unlockAudio();
    stopSpeaking();
    clearInterrupted();
    stopCallSession();
    callModeRef.current = false;
    setCallMode(false);
    voiceModeRef.current = false;
    setVoiceMode(false);
    micPausedRef.current = false;
    setMicPaused(false);
    setVoiceNotice(null);
    setOpen(true);
  }

  function resetConversation() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    sttAbortRef.current?.abort();
    sttAbortRef.current = null;
    stopSpeaking();
    clearInterrupted();
    stopCallSession();
    voiceModeRef.current = false;
    setVoiceMode(false);
    micPausedRef.current = false;
    setMicPaused(false);
    messagesRef.current = [];
    setMessages([]);
    setInput("");
    setError(null);
    setVoiceNotice(null);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore unavailable storage.
    }
    loadingRef.current = false;
    setLoading(false);
  }

  function handleClose() {
    stopSpeaking();
    clearInterrupted();
    stopCallSession();
    voiceModeRef.current = false;
    setVoiceMode(false);
    micPausedRef.current = false;
    setMicPaused(false);
    setOpen(false);
  }

  const voiceSessionActive = callMode || voiceMode;
  const voiceSessionListening = voiceSessionActive && !micPaused;
  const voiceState: VoiceUiState =
    speakingId !== null
      ? "speaking"
      : loading
        ? "thinking"
        : interrupted
          ? "interrupted"
          : voiceSessionListening || (listeningMode !== "idle" && !micPaused)
            ? "listening"
            : "idle";
  const avatarState: GuideAvatarState =
    voiceState === "speaking"
      ? "speaking"
      : voiceState === "thinking"
        ? "thinking"
        : voiceState === "listening" || voiceState === "interrupted"
          ? "listening"
          : "idle";
  const statusLabel =
    voiceState === "speaking"
      ? "Speaking..."
      : voiceState === "thinking"
        ? "Thinking..."
        : voiceState === "interrupted"
          ? "Interrupted"
          : voiceState === "listening"
            ? "Listening..."
            : "Ready";
  const micLabel = voiceMode
    ? micPaused
      ? "Unmute microphone"
      : "Mute microphone"
    : "Start hands-free voice input";
  const callListening = callMode && !micPaused;
  const callRecording = listeningMode === "recording";

  if (callMode) {
    return (
      <CallModeOverlay
        avatarState={avatarState}
        voiceState={voiceState}
        audioLevel={audioLevel}
        messages={messages}
        loading={loading}
        listening={callListening}
        recording={callRecording}
        muted={muted}
        micPaused={micPaused}
        notice={voiceNotice}
        error={error}
        onToggleMic={handleCallMicTap}
        onToggleMute={toggleMute}
        onToggleMicPause={toggleCallMicPause}
        onSwitchToText={switchToText}
        onEndCall={endCall}
      />
    );
  }

  if (!open) {
    return (
      <div
        data-avatar-state={avatarState}
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 z-40 flex max-w-[calc(100vw-1.5rem)] items-center gap-2 sm:right-4"
      >
        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setOpen(true);
          }}
          aria-label="Open Ask the Wiki chat"
          className="inline-flex h-10 items-center gap-2 rounded-full border border-primary/30 bg-primary pl-1.5 pr-3 text-sm font-semibold text-primary-foreground no-underline shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-brand-hover hover:shadow-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:pr-4 dark:border-sage/40"
        >
          <GuideAvatar state={avatarState} audioLevel={audioLevel} size="xs" />
          <span className="sm:hidden">Ask</span>
          <span className="hidden sm:inline">Ask the Wiki</span>
        </button>
        <button
          type="button"
          onClick={startCall}
          aria-label="Start voice call with the Guide"
          title="Call the Guide"
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-primary/30 bg-card px-3 text-sm font-semibold text-primary no-underline shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-secondary hover:shadow-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-4 dark:border-sage/40"
        >
          <Phone className="size-4" />
          <span>Call</span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Ask Valley of the Commons"
      data-avatar-state={avatarState}
      className="fixed bottom-3 left-1/2 z-40 flex h-[min(80dvh,calc(100dvh-5rem))] max-h-[80dvh] w-[calc(100vw-1.5rem)] max-w-md -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card pb-[env(safe-area-inset-bottom)] text-card-foreground shadow-2xl sm:right-5 sm:bottom-5 sm:left-auto sm:h-[560px] sm:max-h-[calc(100dvh-5rem)] sm:w-[400px] sm:max-w-[calc(100vw-2.5rem)] sm:translate-x-0 sm:pb-0"
    >
      {/* Compact avatar portrait header */}
      <div className="flex items-center gap-3 border-b border-border bg-sidebar/70 px-3.5 py-3">
        <GuideAvatar state={avatarState} audioLevel={audioLevel} size="md" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-serif text-[15px] font-semibold leading-tight text-heading">
            Ask Valley of the Commons
          </h2>
          <p className="truncate text-[11px] leading-snug text-muted-foreground">
            Answers only from the website &amp; wiki
          </p>
          <span
            aria-live="polite"
            className={cn(
              "mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium",
              voiceState === "interrupted"
                ? "bg-terracotta/10 text-terracotta"
                : "bg-primary/10 text-primary",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                voiceState === "interrupted" ? "bg-terracotta" : "bg-primary",
                voiceState !== "idle" && "animate-pulse",
              )}
            />
            {statusLabel}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={startCall}
            aria-label="Start voice call"
            title="Voice call"
            className="inline-flex size-8 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary transition-colors hover:bg-primary/20"
          >
            <Phone className="size-4" />
          </button>
          <button
            type="button"
            onClick={toggleTts}
            aria-pressed={ttsEnabled}
            aria-label={ttsEnabled ? "Turn spoken replies off" : "Turn spoken replies on"}
            title={ttsEnabled ? "Speak replies: on" : "Speak replies: off"}
            className={cn(
              "inline-flex size-8 items-center justify-center rounded-full border transition-colors",
              ttsEnabled
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            {ttsEnabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>
          <button
            type="button"
            onClick={resetConversation}
            aria-label="Reset conversation"
            title="Reset conversation"
            className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close chat"
            title="Close chat"
            className="inline-flex size-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-3.5 py-3"
      >
        {messages.length === 0 && !loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-2 py-4 text-center">
            <div className="space-y-1">
              <p className="font-serif text-base text-heading">
                How can I help you explore the valley?
              </p>
              <p className="text-xs text-muted-foreground">
                Ask in English about dates, spaces, equipment, or house rules.
              </p>
            </div>
            <div className="flex w-full flex-col gap-2">
              {STARTER_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    void submitQuestion(question);
                  }}
                  className="rounded-xl border border-border bg-background/70 px-3 py-2 text-left text-xs text-foreground transition-colors hover:border-primary/40 hover:bg-secondary"
                >
                  {question}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {messages.map((message) =>
          message.role === "user" ? (
            <div key={message.id} className="flex justify-end">
              <div className="max-w-[85%] min-w-0 whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm leading-relaxed text-primary-foreground">
                {message.content}
              </div>
            </div>
          ) : (
            <div key={message.id} className="flex flex-col items-start">
              <div className="max-w-[94%] min-w-0 rounded-2xl rounded-bl-md border border-border bg-background/70 px-3.5 py-2.5 text-sm leading-relaxed break-words text-foreground">
                <div className="mb-1.5 flex items-center justify-between gap-3">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                      message.grounded
                        ? "bg-primary/10 text-primary"
                        : "bg-terracotta/10 text-terracotta",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        message.grounded ? "bg-primary" : "bg-terracotta",
                      )}
                    />
                    {message.grounded ? "Grounded" : "Not in wiki"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudio();
                      void speak(message.content, message.id);
                    }}
                    aria-label={
                      speakingId === message.id
                        ? "Stop reading answer aloud"
                        : "Read answer aloud"
                    }
                    title={speakingId === message.id ? "Stop reading" : "Read aloud"}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    {speakingId === message.id ? (
                      <Square className="size-3" />
                    ) : (
                      <Volume2 className="size-3.5" />
                    )}
                  </button>
                </div>
                <p className="whitespace-pre-wrap break-words">{message.content}</p>
                {message.sources && message.sources.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {message.sources.map((source, index) =>
                      source.kind === "wiki" ? (
                        <Link
                          key={`${message.id}-source-${index}`}
                          href={source.url}
                          onClick={handleClose}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground no-underline transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
                        >
                          <FileText className="size-3 shrink-0" />
                          <span className="truncate">{source.title}</span>
                        </Link>
                      ) : (
                        <a
                          key={`${message.id}-source-${index}`}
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
              </div>
            </div>
          ),
        )}

        {loading ? (
          <div className="flex flex-col items-start">
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-border bg-background/70 px-3.5 py-2.5 text-xs text-muted-foreground">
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
          </div>
        ) : null}

        {voiceNotice ? (
          <div
            role="status"
            className="rounded-xl border border-glow/40 bg-glow/10 px-3 py-2 text-xs text-foreground"
          >
            {voiceNotice}
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        ) : null}
      </div>

      {/* Input bar */}
      <div className="border-t border-border bg-sidebar/60 px-3 py-2.5">
        {listeningMode === "recording" ? (
          <div
            role="status"
            className="mb-2 flex items-center justify-center gap-2 text-[11px] font-medium text-terracotta"
          >
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-terracotta opacity-70" />
              <span className="relative inline-flex size-2 rounded-full bg-terracotta" />
            </span>
            Recording {formatDuration(recordingSeconds)} — pause to send
          </div>
        ) : null}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            unlockAudio();
            void submitQuestion(input);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                unlockAudio();
                void submitQuestion(input);
              }
            }}
            placeholder={
              listeningMode === "recording"
                ? "Listening… speak now"
                : voiceMode && !micPaused
                  ? "Listening… speak or type"
                  : "Ask in English..."
            }
            aria-label="Ask a question in English"
            disabled={listeningMode !== "idle"}
            className="h-10 min-w-0 flex-1 rounded-full border border-input bg-card px-3.5 text-sm text-foreground outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-70"
          />
          <button
            type="button"
            onClick={handleChatMicToggle}
            disabled={loading && !voiceMode}
            aria-label={micLabel}
            title={micLabel}
            aria-pressed={voiceMode && !micPaused}
            className={cn(
              "inline-flex size-10 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-50",
              voiceMode && !micPaused
                ? "border-terracotta bg-terracotta text-white"
                : voiceMode && micPaused
                  ? "border-terracotta/50 bg-terracotta/15 text-terracotta"
                  : "border-border bg-card text-foreground hover:bg-secondary",
            )}
          >
            {voiceMode && micPaused ? (
              <MicOff className="size-4" />
            ) : (
              <Mic className="size-4" />
            )}
          </button>
          <button
            type="submit"
            disabled={!input.trim() || loading || listeningMode !== "idle"}
            aria-label="Send question"
            title="Send question"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-brand-hover disabled:opacity-40"
          >
            <SendHorizontal className="size-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
