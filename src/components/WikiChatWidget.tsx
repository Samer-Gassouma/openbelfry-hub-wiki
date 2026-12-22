"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  ExternalLink,
  FileText,
  Mic,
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

import { CallModeOverlay } from "./CallModeOverlay";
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

// Hands-free Call Mode voice activity detection tuning.
const VAD_SPEECH_THRESHOLD = 0.045;
const VAD_MIN_SPEECH_MS = 250;
const VAD_SILENCE_MS = 950;
const VAD_MAX_TURN_MS = 20_000;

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
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listeningMode, setListeningMode] = useState<"idle" | "recording">("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);

  const messagesRef = useRef<ChatMessage[]>([]);
  const ttsEnabledRef = useRef(true);
  const mutedRef = useRef(false);
  const micPausedRef = useRef(false);
  const callModeRef = useRef(false);
  const loadingRef = useRef(false);
  const speakingIdRef = useRef<string | null>(null);
  const listeningModeRef = useRef<"idle" | "recording">("idle");
  const abortControllerRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsUrlRef = useRef<string | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const speechGenerationRef = useRef(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micRafRef = useRef<number | null>(null);
  const discardRecordingRef = useRef(false);

  // Persistent hands-free Call Mode microphone session + VAD state.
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
      stopPlaybackNodes();
      // Inline Call Mode cleanup to avoid state updates during unmount.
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
      if (micRafRef.current !== null) {
        cancelAnimationFrame(micRafRef.current);
        micRafRef.current = null;
      }
      if (micSourceRef.current) {
        try {
          micSourceRef.current.disconnect();
        } catch {
          // Ignore disconnect errors during shutdown.
        }
        micSourceRef.current = null;
      }
      micAnalyserRef.current = null;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        discardRecordingRef.current = true;
        try {
          recorder.stop();
        } catch {
          // Ignore shutdown errors.
        }
      }
      mediaRecorderRef.current = null;
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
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
    stopPlaybackNodes();
    updateSpeakingId(null);
    if (listeningModeRef.current !== "recording") {
      setAudioLevel(0);
    }
  }

  /** Starts the next hands-free VAD turn when Call Mode is idle and listening. */
  function maybeStartCallListening() {
    if (!callModeRef.current) return;
    if (micPausedRef.current) return;
    if (loadingRef.current) return;
    if (speakingIdRef.current !== null) return;
    if (vadActiveRef.current || vadFinalizingRef.current) return;
    if (!callStreamRef.current || !callAnalyserRef.current) return;
    startCallListeningTurn();
  }

  /** Cancels any in-flight VAD turn/recorder without closing the call mic stream. */
  function cancelCallVad() {
    if (vadRafRef.current !== null) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }
    vadActiveRef.current = false;
    vadFinalizingRef.current = false;
    vadTurnIdRef.current += 1;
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

  /** Closes the persistent Call Mode microphone stream and stops all VAD work. */
  function stopCallSession() {
    cancelCallVad();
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

  /** Opens the persistent call microphone once and starts hands-free listening. */
  async function startCallSession() {
    if (!callModeRef.current) return;
    if (callStreamRef.current) {
      maybeStartCallListening();
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setVoiceNotice(
        "Microphone is unavailable in this browser. Switch to Text chat to type your question.",
      );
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
      if (!callModeRef.current || callStreamRef.current) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore stop errors.
          }
        });
        return;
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
      maybeStartCallListening();
    } catch {
      if (callModeRef.current) {
        setVoiceNotice(
          "Microphone access is unavailable. Allow microphone access or switch to Text chat.",
        );
      }
    }
  }

  /** Starts one hands-free VAD turn on the live Call Mode mic stream. */
  function startCallListeningTurn() {
    if (!callModeRef.current) return;
    if (micPausedRef.current) return;
    if (loadingRef.current || speakingIdRef.current !== null) return;
    if (vadActiveRef.current) return;
    const stream = callStreamRef.current;
    const analyser = callAnalyserRef.current;
    if (!stream || !analyser) return;
    if (typeof MediaRecorder === "undefined") {
      setVoiceNotice("Hands-free recording is not supported in this browser.");
      return;
    }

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
    vadSpeechDetectedRef.current = false;
    vadSpeechAccumMsRef.current = 0;
    vadSilenceAccumMsRef.current = 0;
    vadFinalizingRef.current = false;
    const turnStart = performance.now();
    const turnId = vadTurnIdRef.current + 1;
    vadTurnIdRef.current = turnId;
    let lastTs = turnStart;
    let lastLevelUpdate = 0;
    let ended = false;
    vadActiveRef.current = true;

    const clearVadRaf = () => {
      if (vadRafRef.current !== null) {
        cancelAnimationFrame(vadRafRef.current);
        vadRafRef.current = null;
      }
    };

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      if (turnId !== vadTurnIdRef.current) return;
      cancelCallVad();
      maybeStartCallListening();
    };
    recorder.onstop = () => {
      if (turnId !== vadTurnIdRef.current) return;
      const speechDetected = vadSpeechDetectedRef.current;
      vadFinalizingRef.current = false;
      if (vadRecorderRef.current === recorder) vadRecorderRef.current = null;
      vadChunksRef.current = [];
      updateListeningMode("idle");
      if (speakingIdRef.current === null) setAudioLevel(0);
      if (!speechDetected) {
        maybeStartCallListening();
        return;
      }
      const mime = recorder.mimeType || pickRecorderMimeType() || "audio/webm";
      const blob = new Blob(chunks, { type: mime });
      if (blob.size === 0) {
        maybeStartCallListening();
        return;
      }
      void transcribeAndAsk(blob);
    };

    const finishTurn = (send: boolean) => {
      if (ended || turnId !== vadTurnIdRef.current) return;
      ended = true;
      clearVadRaf();
      if (!send) {
        cancelCallVad();
        maybeStartCallListening();
        return;
      }
      vadActiveRef.current = false;
      vadFinalizingRef.current = true;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          vadFinalizingRef.current = false;
          cancelCallVad();
          maybeStartCallListening();
        }
      } else {
        vadFinalizingRef.current = false;
        cancelCallVad();
        maybeStartCallListening();
      }
    };

    try {
      recorder.start(250);
    } catch {
      cancelCallVad();
      setVoiceNotice("Hands-free listening could not start. Tap the mic to retry.");
      return;
    }
    updateListeningMode("recording");

    const loop = (now: number) => {
      if (turnId !== vadTurnIdRef.current) return;
      if (!callModeRef.current || micPausedRef.current) {
        finishTurn(false);
        return;
      }
      if (loadingRef.current || speakingIdRef.current !== null) {
        finishTurn(false);
        return;
      }
      const dt = Math.min(250, Math.max(0, now - lastTs));
      lastTs = now;
      const activeAnalyser = callAnalyserRef.current;
      if (!activeAnalyser) {
        finishTurn(false);
        return;
      }
      const rms = readRawRms(activeAnalyser);
      if (now - lastLevelUpdate >= 50) {
        lastLevelUpdate = now;
        setAudioLevel(readRmsLevel(activeAnalyser));
      }
      if (rms >= VAD_SPEECH_THRESHOLD) {
        vadSpeechAccumMsRef.current += dt;
        vadSilenceAccumMsRef.current = 0;
        if (
          !vadSpeechDetectedRef.current &&
          vadSpeechAccumMsRef.current >= VAD_MIN_SPEECH_MS
        ) {
          vadSpeechDetectedRef.current = true;
        }
      } else {
        vadSpeechAccumMsRef.current = 0;
        if (vadSpeechDetectedRef.current) {
          vadSilenceAccumMsRef.current += dt;
          if (vadSilenceAccumMsRef.current >= VAD_SILENCE_MS) {
            finishTurn(true);
            return;
          }
        }
      }
      if (now - turnStart >= VAD_MAX_TURN_MS) {
        finishTurn(vadSpeechDetectedRef.current);
        return;
      }
      vadRafRef.current = requestAnimationFrame(loop);
    };
    vadRafRef.current = requestAnimationFrame(loop);
  }

  /** Immediately ends the current VAD turn and sends it when speech was heard. */
  function stopCallVadTurnAndSend() {
    if (vadFinalizingRef.current) return;
    const recorder = vadRecorderRef.current;
    if (!recorder || !vadActiveRef.current) return;
    if (!vadSpeechDetectedRef.current) return;
    vadActiveRef.current = false;
    vadFinalizingRef.current = true;
    if (vadRafRef.current !== null) {
      cancelAnimationFrame(vadRafRef.current);
      vadRafRef.current = null;
    }
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        vadFinalizingRef.current = false;
        cancelCallVad();
        maybeStartCallListening();
      }
    } else {
      vadFinalizingRef.current = false;
      cancelCallVad();
      maybeStartCallListening();
    }
  }

  /** Center mic button in Call Mode: interrupt, finish speaking turn, or listen. */
  function handleCallMicTap() {
    unlockAudio();
    if (speakingIdRef.current !== null) {
      stopSpeaking();
      maybeStartCallListening();
      return;
    }
    if (loadingRef.current) return;
    if (vadActiveRef.current) {
      if (vadSpeechDetectedRef.current) {
        stopCallVadTurnAndSend();
      }
      return;
    }
    if (micPausedRef.current) {
      micPausedRef.current = false;
      setMicPaused(false);
      maybeStartCallListening();
      return;
    }
    if (!callStreamRef.current) {
      void startCallSession();
      return;
    }
    maybeStartCallListening();
  }

  /** Pauses/resumes hands-free listening without ending the call or guide audio. */
  function toggleCallMicPause() {
    unlockAudio();
    const next = !micPausedRef.current;
    micPausedRef.current = next;
    setMicPaused(next);
    if (next) {
      cancelCallVad();
    } else {
      if (!callStreamRef.current) {
        void startCallSession();
      } else {
        maybeStartCallListening();
      }
    }
  }

  /** Fallback playback without createMediaElementSource (never mutes on suspend). */
  async function playAudioElementFallback(
    arrayBuffer: ArrayBuffer,
    generation: number,
    contentType = "audio/mpeg",
  ): Promise<void> {
    const url = URL.createObjectURL(new Blob([arrayBuffer], { type: contentType }));
    ttsUrlRef.current = url;
    const element = new Audio(url);
    element.preload = "auto";
    audioElRef.current = element;

    const cleanup = () => {
      if (audioElRef.current === element) audioElRef.current = null;
      if (ttsUrlRef.current === url) {
        URL.revokeObjectURL(url);
        ttsUrlRef.current = null;
      }
    };
    const finish = () => {
      cleanup();
      if (speechGenerationRef.current === generation) {
        updateSpeakingId(null);
        if (listeningModeRef.current !== "recording") setAudioLevel(0);
        maybeStartCallListening();
      }
    };

    element.onended = finish;
    element.onerror = () => {
      cleanup();
      if (speechGenerationRef.current === generation) {
        setVoiceNotice("Spoken audio could not be played. Please try again.");
        updateSpeakingId(null);
        if (listeningModeRef.current !== "recording") setAudioLevel(0);
        maybeStartCallListening();
      }
    };

    try {
      await element.play();
    } catch (caught) {
      if (speechGenerationRef.current !== generation) return;
      cleanup();
      const name = caught instanceof Error ? caught.name : "";
      setVoiceNotice(
        name === "NotAllowedError"
          ? "Sound was blocked by your browser. Tap once on the page, then tap the speaker icon to hear this answer."
          : "Spoken audio is unavailable right now. Please try again.",
      );
      updateSpeakingId(null);
      if (listeningModeRef.current !== "recording") setAudioLevel(0);
      maybeStartCallListening();
    }
  }

  async function speak(rawText: string, messageId: string) {
    const text = rawText.trim();
    if (!text) return;
    if (speakingIdRef.current === messageId) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    speechGenerationRef.current += 1;
    const generation = speechGenerationRef.current;
    updateSpeakingId(messageId);
    setVoiceNotice(null);

    try {
      const response = await fetch("/api/voice/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        cache: "no-store",
      });
      if (speechGenerationRef.current !== generation) return;
      if (!response.ok) throw new Error(`tts_http_${response.status}`);
      const contentType = response.headers.get("content-type") || "audio/mpeg";
      const arrayBuffer = await response.arrayBuffer();
      if (speechGenerationRef.current !== generation) return;
      if (arrayBuffer.byteLength === 0) throw new Error("tts_empty_audio");

      const ctx = ensureAudioContext();
      if (ctx) {
        try {
          if (ctx.state === "suspended") await ctx.resume();
        } catch {
          // If resume fails, fall back to the HTMLAudioElement path below.
        }
      }
      if (speechGenerationRef.current !== generation) return;

      if (ctx && ctx.state === "running" && typeof ctx.decodeAudioData === "function") {
        try {
          const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
          if (speechGenerationRef.current !== generation) return;
          const analyser = ensurePlaybackAnalyser(ctx);
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(analyser);
          analyser.connect(ctx.destination);
          playbackSourceRef.current = source;

          source.onended = () => {
            if (playbackSourceRef.current !== source) return;
            stopPlaybackNodes();
            if (speechGenerationRef.current === generation) {
              updateSpeakingId(null);
              if (listeningModeRef.current !== "recording") setAudioLevel(0);
              maybeStartCallListening();
            }
          };

          let lastUpdate = 0;
          const loop = (now: number) => {
            if (speechGenerationRef.current !== generation) return;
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
          stopPlaybackNodes();
          if (speechGenerationRef.current !== generation) return;
        }
      }

      await playAudioElementFallback(arrayBuffer, generation, contentType);
    } catch {
      if (speechGenerationRef.current !== generation) return;
      stopPlaybackNodes();
      setVoiceNotice("Spoken audio is unavailable right now. Please try again.");
      updateSpeakingId(null);
      if (listeningModeRef.current !== "recording") setAudioLevel(0);
      maybeStartCallListening();
    }
  }

  function cleanupMic() {
    if (micRafRef.current !== null) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      micSourceRef.current = null;
    }
    micAnalyserRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
    updateListeningMode("idle");
    setAudioLevel(0);
  }

  async function startRecording() {
    if (loadingRef.current) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Voice input is not supported in this browser. You can type your question instead.");
      return;
    }
    stopSpeaking();
    setError(null);
    setVoiceNotice(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (mediaRecorderRef.current !== null || loadingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;

      // Connect the live mic stream to an AnalyserNode so waves/mouth react live.
      const ctx = ensureAudioContext();
      if (ctx) {
        try {
          if (ctx.state === "suspended") await ctx.resume();
        } catch {
          // Ignore resume errors; recording still proceeds.
        }
        try {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.4;
          const source = ctx.createMediaStreamSource(stream);
          source.connect(analyser);
          micAnalyserRef.current = analyser;
          micSourceRef.current = source;
          let lastUpdate = 0;
          const loop = (now: number) => {
            const activeAnalyser = micAnalyserRef.current;
            if (!activeAnalyser) return;
            if (now - lastUpdate >= 50) {
              lastUpdate = now;
              setAudioLevel(readRmsLevel(activeAnalyser));
            }
            micRafRef.current = requestAnimationFrame(loop);
          };
          micRafRef.current = requestAnimationFrame(loop);
        } catch {
          // Live mic level is optional; MediaRecorder still captures audio.
        }
      }

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      discardRecordingRef.current = false;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const resolvedMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: resolvedMime });
        const shouldDiscard = discardRecordingRef.current;
        discardRecordingRef.current = false;
        cleanupMic();
        if (shouldDiscard) return;
        if (blob.size === 0) {
          setError("No audio was recorded. Please try again.");
          return;
        }
        void transcribeAndAsk(blob);
      };
      recorder.onerror = () => {
        cleanupMic();
        setError("Recording failed. Please try again or type your question.");
      };

      recorder.start();
      updateListeningMode("recording");
    } catch {
      cleanupMic();
      setError(
        "Microphone access was denied. Allow microphone access or type your question instead.",
      );
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        cleanupMic();
      }
    } else {
      cleanupMic();
    }
  }

  function cancelRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      discardRecordingRef.current = true;
      try {
        recorder.stop();
      } catch {
        discardRecordingRef.current = false;
        cleanupMic();
        return;
      }
      updateListeningMode("idle");
      if (micRafRef.current !== null) {
        cancelAnimationFrame(micRafRef.current);
        micRafRef.current = null;
      }
      setAudioLevel(0);
    } else {
      discardRecordingRef.current = false;
      cleanupMic();
    }
  }

  function toggleListening() {
    unlockAudio();
    if (listeningModeRef.current !== "idle") {
      stopRecording();
      return;
    }
    void startRecording();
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
        if (callModeRef.current && !transcript) {
          // Empty or failed STT: resume hands-free listening in Call Mode.
          maybeStartCallListening();
        }
      }
    }

    if (controller.signal.aborted) return;
    // Append the user's message and start /api/chat immediately so Call Mode
    // shows YOU: "<transcript>" + "Guide is thinking..." while the answer loads.
    await submitQuestion(transcript, { mode: callModeRef.current ? "voice" : "text" });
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
    const mode = options?.mode ?? (callModeRef.current ? "voice" : "text");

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
        maybeStartCallListening();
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
      maybeStartCallListening();
    }
  }

  function startCall() {
    unlockAudio();
    setError(null);
    setVoiceNotice(null);
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
    stopCallSession();
    micPausedRef.current = false;
    setMicPaused(false);
    callModeRef.current = true;
    setCallMode(true);
    void startCallSession();
  }

  function endCall() {
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
    stopCallSession();
    callModeRef.current = false;
    setCallMode(false);
    micPausedRef.current = false;
    setMicPaused(false);
    setVoiceNotice(null);
  }

  function switchToText() {
    unlockAudio();
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
    stopCallSession();
    callModeRef.current = false;
    setCallMode(false);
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
    if (listeningModeRef.current !== "idle") cancelRecording();
    stopCallSession();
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
    if (listeningModeRef.current !== "idle") cancelRecording();
    stopCallSession();
    setOpen(false);
  }

  const avatarState: GuideAvatarState =
    speakingId !== null
      ? "speaking"
      : listeningMode !== "idle"
        ? "listening"
        : loading
          ? "thinking"
          : "idle";
  const statusLabel =
    avatarState === "speaking"
      ? "Speaking..."
      : avatarState === "listening"
        ? "Listening..."
        : avatarState === "thinking"
          ? "Thinking..."
          : "Ready";
  const micLabel =
    listeningMode === "idle" ? "Start voice input" : "Stop recording and send";
  const callListening = listeningMode !== "idle" && !micPaused;

  if (callMode) {
    return (
      <CallModeOverlay
        avatarState={avatarState}
        audioLevel={audioLevel}
        messages={messages}
        loading={loading}
        listening={callListening}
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
        className="fixed bottom-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2"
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
      className="fixed inset-x-2 bottom-2 top-16 z-40 flex max-w-full flex-col overflow-hidden rounded-2xl border border-border bg-card pb-[env(safe-area-inset-bottom)] text-card-foreground shadow-2xl sm:inset-auto sm:bottom-5 sm:right-5 sm:h-[560px] sm:max-h-[calc(100dvh-5rem)] sm:w-[400px] sm:pb-0"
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
            className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary"
          >
            <span
              className={cn(
                "size-1.5 rounded-full bg-primary",
                avatarState !== "idle" && "animate-pulse",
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
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm leading-relaxed text-primary-foreground">
                {message.content}
              </div>
            </div>
          ) : (
            <div key={message.id} className="flex flex-col items-start">
              <div className="max-w-[94%] rounded-2xl rounded-bl-md border border-border bg-background/70 px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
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
            Recording {formatDuration(recordingSeconds)} — tap stop to send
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
              listeningMode === "recording" ? "Listening… tap stop to send" : "Ask in English..."
            }
            aria-label="Ask a question in English"
            disabled={listeningMode !== "idle"}
            className="h-10 min-w-0 flex-1 rounded-full border border-input bg-card px-3.5 text-sm text-foreground outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-70"
          />
          <button
            type="button"
            onClick={toggleListening}
            disabled={loading}
            aria-label={micLabel}
            title={micLabel}
            className={cn(
              "inline-flex size-10 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-50",
              listeningMode !== "idle"
                ? "border-terracotta bg-terracotta text-white"
                : "border-border bg-card text-foreground hover:bg-secondary",
            )}
          >
            {listeningMode !== "idle" ? (
              <Square className="size-4" />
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
