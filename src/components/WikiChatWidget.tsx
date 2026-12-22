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

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  if (typeof MediaRecorder.isTypeSupported !== "function") return undefined;
  return RECORDER_MIME_CANDIDATES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

/**
 * Floating grounded English text + voice chat widget with realistic 3D Guide
 * Avatar, backend Faster-Whisper STT / Piper TTS, Web Audio lip-sync, and a
 * full-screen Call Mode.
 */
export function WikiChatWidget() {
  const [open, setOpen] = useState(false);
  const [callMode, setCallMode] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listeningMode, setListeningMode] = useState<"idle" | "recording">("idle");
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);

  const messagesRef = useRef<ChatMessage[]>([]);
  const ttsEnabledRef = useRef(false);
  const mutedRef = useRef(false);
  const callModeRef = useRef(false);
  const loadingRef = useRef(false);
  const speakingIdRef = useRef<string | null>(null);
  const listeningModeRef = useRef<"idle" | "recording">("idle");
  const abortControllerRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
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

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    ttsEnabledRef.current = ttsEnabled;
  }, [ttsEnabled]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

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
      springPlaybackCleanup();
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

  function springPlaybackCleanup() {
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    const audio = audioElRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
        // Ignore pause errors.
      }
      audioElRef.current = null;
    }
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      playbackSourceRef.current = null;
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

  function ensurePlaybackAnalyser(ctx: AudioContext): AnalyserNode {
    if (!playbackAnalyserRef.current) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.45;
      analyser.connect(ctx.destination);
      playbackAnalyserRef.current = analyser;
    }
    return playbackAnalyserRef.current;
  }

  function stopSpeaking() {
    speechGenerationRef.current += 1;
    springPlaybackCleanup();
    updateSpeakingId(null);
    if (listeningModeRef.current !== "recording") {
      setAudioLevel(0);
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
      const blob = await response.blob();
      if (speechGenerationRef.current !== generation) return;
      if (blob.size === 0) throw new Error("tts_empty_audio");

      const ctx = ensureAudioContext();
      if (!ctx) throw new Error("audio_context_unavailable");
      try {
        if (ctx.state === "suspended") await ctx.resume();
      } catch {
        // Playback below will surface an autoplay error if still suspended.
      }
      if (speechGenerationRef.current !== generation) return;

      const url = URL.createObjectURL(blob);
      ttsUrlRef.current = url;
      const element = new Audio(url);
      element.preload = "auto";
      audioElRef.current = element;

      const analyser = ensurePlaybackAnalyser(ctx);
      try {
        playbackSourceRef.current?.disconnect();
      } catch {
        // Ignore stale source disconnect errors.
      }
      const source = ctx.createMediaElementSource(element);
      playbackSourceRef.current = source;
      source.connect(analyser);

      const cleanupElement = () => {
        if (playbackRafRef.current !== null) {
          cancelAnimationFrame(playbackRafRef.current);
          playbackRafRef.current = null;
        }
        if (ttsUrlRef.current === url) {
          URL.revokeObjectURL(url);
          ttsUrlRef.current = null;
        }
        if (audioElRef.current === element) {
          audioElRef.current = null;
        }
        if (playbackSourceRef.current === source) {
          try {
            source.disconnect();
          } catch {
            // Ignore disconnect errors.
          }
          playbackSourceRef.current = null;
        }
      };

      element.onended = () => {
        cleanupElement();
        if (speechGenerationRef.current === generation) {
          updateSpeakingId(null);
          if (listeningModeRef.current !== "recording") setAudioLevel(0);
        }
      };
      element.onerror = () => {
        cleanupElement();
        if (speechGenerationRef.current === generation) {
          setVoiceNotice("Spoken audio could not be played.");
          updateSpeakingId(null);
          if (listeningModeRef.current !== "recording") setAudioLevel(0);
        }
      };

      let lastUpdate = 0;
      const loop = (now: number) => {
        if (speechGenerationRef.current !== generation) return;
        if (now - lastUpdate >= 50) {
          lastUpdate = now;
          setAudioLevel(readRmsLevel(analyser));
        }
        playbackRafRef.current = requestAnimationFrame(loop);
      };
      playbackRafRef.current = requestAnimationFrame(loop);

      try {
        await element.play();
      } catch (caught) {
        if (speechGenerationRef.current !== generation) return;
        cleanupElement();
        const name = caught instanceof Error ? caught.name : "";
        setVoiceNotice(
          name === "NotAllowedError"
            ? "Sound was blocked by your browser. Tap once on the page, then try again."
            : "Spoken audio is unavailable right now. Please try again.",
        );
        updateSpeakingId(null);
        if (listeningModeRef.current !== "recording") setAudioLevel(0);
      }
    } catch {
      if (speechGenerationRef.current !== generation) return;
      springPlaybackCleanup();
      setVoiceNotice("Spoken audio is unavailable right now. Please try again.");
      updateSpeakingId(null);
      if (listeningModeRef.current !== "recording") setAudioLevel(0);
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
        throw new Error("I couldn't hear a question. Please tap the mic and try again.");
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
      }
    }

    if (controller.signal.aborted) return;
    await submitQuestion(transcript);
  }

  async function submitQuestion(rawQuestion: string) {
    const question = rawQuestion.trim();
    if (!question || loadingRef.current) return;
    stopSpeaking();
    setError(null);
    setVoiceNotice(null);
    const history = historyFromMessages(messagesRef.current);
    const userMessage: ChatMessage = { id: newId(), role: "user", content: question };
    setMessages((previous) => [...previous, userMessage]);
    setInput("");
    loadingRef.current = true;
    setLoading(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: question, history }),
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
      setMessages((previous) => [...previous, assistantMessage]);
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
      }
    }
  }

  function toggleTts() {
    const next = !ttsEnabled;
    ttsEnabledRef.current = next;
    setTtsEnabled(next);
    if (!next) stopSpeaking();
  }

  function toggleMute() {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    if (next) stopSpeaking();
  }

  function startCall() {
    setError(null);
    setVoiceNotice(null);
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
    callModeRef.current = true;
    setCallMode(true);
    // Prime the AudioContext on this user gesture so later TTS can play.
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
  }

  function endCall() {
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
    callModeRef.current = false;
    setCallMode(false);
    setVoiceNotice(null);
  }

  function switchToText() {
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
    callModeRef.current = false;
    setCallMode(false);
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
    setMessages([]);
    messagesRef.current = [];
    setInput("");
    setError(null);
    setVoiceNotice(null);
    loadingRef.current = false;
    setLoading(false);
  }

  function handleClose() {
    stopSpeaking();
    if (listeningModeRef.current !== "idle") cancelRecording();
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

  if (callMode) {
    return (
      <CallModeOverlay
        avatarState={avatarState}
        audioLevel={audioLevel}
        messages={messages}
        loading={loading}
        listening={listeningMode !== "idle"}
        muted={muted}
        notice={voiceNotice}
        error={error}
        onToggleMic={toggleListening}
        onToggleMute={toggleMute}
        onSwitchToText={switchToText}
        onEndCall={endCall}
      />
    );
  }

  if (!open) {
    return (
      <div className="fixed bottom-5 right-5 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Ask the Wiki chat"
          className="inline-flex h-10 items-center gap-2 rounded-full border border-primary/30 bg-primary pl-1.5 pr-4 text-sm font-semibold text-primary-foreground no-underline shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-brand-hover hover:shadow-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-sage/40"
        >
          <GuideAvatar state={avatarState} audioLevel={audioLevel} size="xs" />
          <span>Ask the Wiki</span>
        </button>
        <button
          type="button"
          onClick={startCall}
          aria-label="Start voice call with the Guide"
          title="Call the Guide"
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-primary/30 bg-card px-4 text-sm font-semibold text-primary no-underline shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-secondary hover:shadow-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-sage/40"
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
      className="fixed bottom-5 right-5 z-40 flex h-[560px] max-h-[calc(100vh-5rem)] w-[380px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl sm:w-[410px]"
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
                  onClick={() => void submitQuestion(question)}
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
                    onClick={() => void speak(message.content, message.id)}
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
