"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  ExternalLink,
  FileText,
  Mic,
  RotateCcw,
  SendHorizontal,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import type { ChatHistoryItem, ChatResponseBody, ChatSource } from "@/lib/chat-grounding";
import { cn } from "@/lib/utils";

import {
  GuideAvatar,
  type GuideAvatarState,
  type GuideAvatarViseme,
} from "./GuideAvatar";

const STARTER_QUESTIONS = [
  "When is Valley of the Commons 2027?",
  "How do I use the espresso machine?",
  "What are the quiet coworking rules?",
];

const FALLBACK_VISEMES: GuideAvatarViseme[] = [
  "slight",
  "open",
  "wide",
  "slight",
  "round",
  "open",
  "slight",
  "wide",
];

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  grounded?: boolean;
  sources?: ChatSource[];
  transcript?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const candidates = english.length > 0 ? english : voices;

  const score = (voice: SpeechSynthesisVoice): number => {
    let value = 0;
    const lang = voice.lang.toLowerCase();
    if (lang.startsWith("en-us")) value += 6;
    else if (lang.startsWith("en-gb")) value += 5;
    else if (lang.startsWith("en")) value += 3;
    const name = voice.name.toLowerCase();
    if (name.includes("natural") || name.includes("neural") || name.includes("premium")) {
      value += 4;
    }
    if (
      name.includes("google") ||
      name.includes("samantha") ||
      name.includes("serena") ||
      name.includes("daniel") ||
      name.includes("alex")
    ) {
      value += 2;
    }
    return value;
  };

  return [...candidates].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Maps a spoken word or character to a mouth viseme. */
function visemeForWord(input: string): GuideAvatarViseme {
  const cleaned = input.toLowerCase().replace(/[^a-z]/g, "");
  if (!cleaned) return "closed";
  const firstVowel = cleaned.match(/[aeiou]/)?.[0];
  if (firstVowel === "a") return "open";
  if (firstVowel === "e" || firstVowel === "i") return "wide";
  if (firstVowel === "o" || firstVowel === "u") return "round";
  if (cleaned.includes("w")) return "round";
  return "slight";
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

/** Floating grounded English text + voice chat widget with animated Guide Avatar. */
export function WikiChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [viseme, setViseme] = useState<GuideAvatarViseme>("closed");
  const [listeningMode, setListeningMode] = useState<"idle" | "recognition" | "recording">(
    "idle",
  );
  const [interimText, setInterimText] = useState("");
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const messagesRef = useRef<ChatMessage[]>([]);
  const ttsEnabledRef = useRef(false);
  const loadingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const discardRecordingRef = useRef(false);
  const speechGenerationRef = useRef(0);
  const fallbackTimerRef = useRef<number | null>(null);
  const lastBoundaryAtRef = useRef(0);
  const fallbackIndexRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    ttsEnabledRef.current = ttsEnabled;
  }, [ttsEnabled]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Warm up the browser voice list (some browsers load it asynchronously).
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    const loadVoices = () => {
      synth.getVoices();
    };
    loadVoices();
    synth.addEventListener("voiceschanged", loadVoices);
    return () => synth.removeEventListener("voiceschanged", loadVoices);
  }, []);

  // Auto-scroll to the newest message.
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [messages, loading, error, open]);

  // Live recording timer for the MediaRecorder fallback.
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

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearInterval(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speechGenerationRef.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    clearFallbackTimer();
    setSpeakingId(null);
    setViseme("closed");
  }, [clearFallbackTimer]);

  const speak = useCallback(
    (rawText: string, messageId: string) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
      const text = rawText.trim();
      if (!text) return;
      if (speakingId === messageId) {
        stopSpeaking();
        return;
      }

      speechGenerationRef.current += 1;
      const generation = speechGenerationRef.current;
      window.speechSynthesis.cancel();
      clearFallbackTimer();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      const voice = pickEnglishVoice();
      if (voice) utterance.voice = voice;
      utterance.rate = 1;
      utterance.pitch = 1;

      lastBoundaryAtRef.current = 0;
      fallbackIndexRef.current = 0;
      setSpeakingId(messageId);
      setViseme("slight");

      const finish = () => {
        if (speechGenerationRef.current !== generation) return;
        clearFallbackTimer();
        setSpeakingId(null);
        setViseme("closed");
      };

      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (speechGenerationRef.current !== generation) return;
        lastBoundaryAtRef.current = Date.now();
        const charIndex = typeof event.charIndex === "number" ? event.charIndex : 0;
        const remaining = text.slice(charIndex);
        const wordMatch = /^[A-Za-z']+/.exec(remaining);
        const snippet = wordMatch ? wordMatch[0] : remaining.slice(0, 1);
        if (!snippet.trim()) {
          setViseme("closed");
          return;
        }
        setViseme(visemeForWord(snippet));
      };
      utterance.onend = finish;
      utterance.onerror = finish;

      fallbackTimerRef.current = window.setInterval(() => {
        if (speechGenerationRef.current !== generation) return;
        if (Date.now() - lastBoundaryAtRef.current < 280) return;
        fallbackIndexRef.current = (fallbackIndexRef.current + 1) % FALLBACK_VISEMES.length;
        setViseme(FALLBACK_VISEMES[fallbackIndexRef.current] ?? "slight");
      }, 150);

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        finish();
      }
    },
    [clearFallbackTimer, speakingId, stopSpeaking],
  );

  useEffect(() => {
    return () => {
      speechGenerationRef.current += 1;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (fallbackTimerRef.current !== null) {
        window.clearInterval(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      const recognition = recognitionRef.current;
      if (recognition) {
        recognitionRef.current = null;
        try {
          recognition.abort();
        } catch {
          // Ignore shutdown errors.
        }
      }
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        discardRecordingRef.current = true;
        try {
          recorder.stop();
        } catch {
          // Ignore shutdown errors.
        }
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    };
  }, []);

  async function submitQuestion(rawQuestion: string) {
    const question = rawQuestion.trim();
    if (!question || loadingRef.current) return;
    stopSpeaking();
    setError(null);
    const history = historyFromMessages(messagesRef.current);
    const userMessage: ChatMessage = { id: newId(), role: "user", content: question };
    setMessages((previous) => [...previous, userMessage]);
    setInput("");
    setInterimText("");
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
      if (ttsEnabledRef.current) {
        speak(data.answer, assistantId);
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

  async function submitAudio(blob: Blob) {
    if (loadingRef.current) return;
    stopSpeaking();
    setError(null);
    const history = historyFromMessages(messagesRef.current);
    const placeholderId = newId();
    setMessages((previous) => [
      ...previous,
      { id: placeholderId, role: "user", content: "Voice question" },
    ]);
    loadingRef.current = true;
    setLoading(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const form = new FormData();
      const mimeType = blob.type || "audio/webm";
      const extension = mimeType.includes("mp4")
        ? "m4a"
        : mimeType.includes("ogg")
          ? "ogg"
          : mimeType.includes("wav")
            ? "wav"
            : mimeType.includes("mpeg")
              ? "mp3"
              : "webm";
      form.append("audio", new File([blob], `question.${extension}`, { type: mimeType }));
      form.append("history", JSON.stringify(history));

      const response = await fetch("/api/chat", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const data = (await response.json()) as Partial<ChatResponseBody> & {
        message?: string;
      };
      if (!response.ok || typeof data.answer !== "string") {
        throw new Error(
          typeof data.message === "string" && data.message.trim()
            ? data.message.trim()
            : "Could not process your voice question. Please try again.",
        );
      }
      const transcript = typeof data.transcript === "string" ? data.transcript.trim() : "";
      setMessages((previous) =>
        previous.map((message) =>
          message.id === placeholderId
            ? {
                ...message,
                content: transcript || "Voice question",
                transcript: transcript || undefined,
              }
            : message,
        ),
      );
      const assistantId = newId();
      const assistantMessage: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: data.answer,
        grounded: data.grounded === true,
        sources: Array.isArray(data.sources) ? data.sources : [],
      };
      setMessages((previous) => [...previous, assistantMessage]);
      if (ttsEnabledRef.current) {
        speak(data.answer, assistantId);
      }
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : "Voice chat is unavailable right now. Please try again.",
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }

  async function startRecording() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Voice input is not supported in this browser. You can type your question instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recognitionRef.current !== null) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      discardRecordingRef.current = false;
      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: mimeType });
        mediaRecorderRef.current = null;
        const activeStream = mediaStreamRef.current ?? stream;
        activeStream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        setListeningMode("idle");
        const shouldDiscard = discardRecordingRef.current;
        discardRecordingRef.current = false;
        if (!shouldDiscard && blob.size > 0) {
          void submitAudio(blob);
        }
      };
      recorder.onerror = () => {
        mediaRecorderRef.current = null;
        (mediaStreamRef.current ?? stream).getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        setListeningMode("idle");
        setError("Recording failed. Please try again or type your question.");
      };

      recorder.start();
      setListeningMode("recording");
    } catch {
      setError(
        "Microphone access was denied. Allow microphone access or type your question instead.",
      );
    }
  }

  function startListening() {
    if (loadingRef.current) return;
    stopSpeaking();
    setError(null);
    const RecognitionCtor = getSpeechRecognitionCtor();
    if (RecognitionCtor) {
      const recognition = new RecognitionCtor();
      recognition.lang = "en-US";
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        let interim = "";
        let finalText = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (!result) continue;
          const transcript = result[0]?.transcript ?? "";
          if (result.isFinal) finalText += transcript;
          else interim += transcript;
        }
        if (interim.trim()) setInterimText(interim.trim());
        if (finalText.trim()) {
          const question = finalText.trim();
          recognitionRef.current = null;
          setListeningMode("idle");
          setInterimText("");
          try {
            recognition.stop();
          } catch {
            // Ignore stop errors.
          }
          void submitQuestion(question);
        }
      };
      recognition.onerror = (event) => {
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        setListeningMode("idle");
        setInterimText("");
        const code = event.error ?? "";
        if (code && code !== "aborted" && code !== "no-speech") {
          setError("Voice input is unavailable right now. You can type your question instead.");
        }
      };
      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        setListeningMode("idle");
        setInterimText("");
      };

      recognitionRef.current = recognition;
      setListeningMode("recognition");
      setInterimText("");
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        setListeningMode("idle");
        setError("Voice input could not start. Please try again or type your question.");
      }
      return;
    }
    void startRecording();
  }

  function stopListening() {
    const recognition = recognitionRef.current;
    if (recognition) {
      recognitionRef.current = null;
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors.
      }
      setListeningMode("idle");
      setInterimText("");
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        setListeningMode("idle");
      }
    }
  }

  function cancelListening() {
    const recognition = recognitionRef.current;
    if (recognition) {
      recognitionRef.current = null;
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors.
      }
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      discardRecordingRef.current = true;
      try {
        recorder.stop();
      } catch {
        discardRecordingRef.current = false;
        mediaRecorderRef.current = null;
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
    }
    setListeningMode("idle");
    setInterimText("");
  }

  function toggleListening() {
    if (listeningMode !== "idle") {
      stopListening();
      return;
    }
    startListening();
  }

  function toggleTts() {
    const next = !ttsEnabled;
    ttsEnabledRef.current = next;
    setTtsEnabled(next);
    if (!next) stopSpeaking();
  }

  function resetConversation() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    stopSpeaking();
    cancelListening();
    setMessages([]);
    messagesRef.current = [];
    setInput("");
    setInterimText("");
    setError(null);
    loadingRef.current = false;
    setLoading(false);
  }

  function handleClose() {
    stopSpeaking();
    cancelListening();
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
  const avatarViseme: GuideAvatarViseme = avatarState === "speaking" ? viseme : "closed";
  const statusLabel =
    avatarState === "speaking"
      ? "Speaking..."
      : avatarState === "listening"
        ? "Listening..."
        : avatarState === "thinking"
          ? "Thinking..."
          : "Ready";
  const displayedInput =
    listeningMode === "recognition" && interimText ? interimText : input;
  const micLabel =
    listeningMode === "idle"
      ? "Start voice input"
      : listeningMode === "recording"
        ? "Stop recording and send"
        : "Stop listening";

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Ask the Wiki chat"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 rounded-full border border-primary/30 bg-primary py-1.5 pl-1.5 pr-4 text-sm font-semibold text-primary-foreground no-underline shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-brand-hover hover:shadow-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-sage/40"
      >
        <GuideAvatar state={avatarState} viseme={avatarViseme} size="sm" />
        <span>Ask the Wiki</span>
      </button>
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
        <GuideAvatar state={avatarState} viseme={avatarViseme} size="md" />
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
                    onClick={() => speak(message.content, message.id)}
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
        ) : listeningMode === "recognition" ? (
          <div
            role="status"
            className="mb-2 flex items-center justify-center gap-2 text-[11px] font-medium text-primary"
          >
            <span className="size-2 animate-pulse rounded-full bg-primary" />
            Listening… speak your question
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
            value={displayedInput}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submitQuestion(input);
              }
            }}
            placeholder={
              listeningMode === "recognition" ? "Listening…" : "Ask in English..."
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
