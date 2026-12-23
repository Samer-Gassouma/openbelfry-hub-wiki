"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  Check,
  Info,
  Link2,
  Loader2,
  Lock,
  MessagesSquare,
  Mic,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";

import type { EntryType, Room, WikiHighlight, WikiPage } from "@/lib/db";
import {
  CATEGORY_OPTIONS,
  categoryLabel,
  formatTimestamp,
  type MediaAnalyzeResponse,
  type RelatedMatchSummary,
  type RelatedResponse,
  type UploadResponse,
} from "@/lib/hub-constants";
import type { HubRole } from "@/lib/types";
import { cn } from "@/lib/utils";

import { Markdown } from "./Markdown";
import { useToast } from "./Toast";
import { VideoHighlightPlayer, VoiceNotePlayer } from "./VideoHighlightPlayer";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Textarea } from "./ui/textarea";
import { notifySessionChange, useHubSession } from "./useHubSession";

type CreateMode = "type" | "voice" | "video";
type MediaMode = "audio" | "video";

interface WikiEditorClientProps {
  mode: "create" | "edit";
  rooms: Room[];
  pages?: WikiPage[];
  page?: WikiPage;
  initialEntryType?: EntryType;
  initialParentSlug?: string | null;
  initialMode?: CreateMode;
}

const ACCESS_OPTIONS: Array<{ value: HubRole; label: string }> = [
  { value: "viewer", label: "Open to all" },
  { value: "member", label: "Members" },
  { value: "host", label: "Host approval" },
  { value: "admin", label: "Admins" },
];

const MODE_OPTIONS: Array<{
  value: CreateMode;
  label: string;
  icon: typeof PenLine;
}> = [
  { value: "type", label: "Type", icon: PenLine },
  { value: "voice", label: "Voice", icon: Mic },
  { value: "video", label: "Video", icon: Video },
];

const NO_ROOM = "__none__";

interface AnalysisStatus {
  mediaMode: MediaMode;
  aiMode: "gemini" | "fallback";
  notice: string;
}

interface MediaErrorState {
  mediaMode: MediaMode;
  message: string;
}

function AnalysisBanner({ status }: { status: AnalysisStatus }) {
  const isGemini = status.aiMode === "gemini";
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed",
        isGemini
          ? "border-sage/45 bg-sage/15 text-primary"
          : "border-glow/60 bg-glow/15 text-terracotta",
      )}
    >
      {isGemini ? (
        <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      )}
      <div>
        <span className="font-semibold">
          {isGemini ? "Analyzed with AI" : "Fallback draft"}
        </span>
        <span className="mt-0.5 block">{status.notice}</span>
      </div>
    </div>
  );
}

function Waveform({ active }: { active: boolean }) {
  const bars = useMemo(
    () =>
      Array.from({ length: 28 }, (_, index) => ({
        height: 10 + ((index * 7) % 26),
        delay: ((index * 11) % 9) * 0.08,
      })),
    [],
  );
  return (
    <div
      className="flex h-12 items-center gap-1"
      aria-hidden="true"
    >
      {bars.map((bar, index) => (
        <span
          key={index}
          className={cn(
            "w-1 rounded-full bg-primary/70",
            active && "waveform-bar",
          )}
          style={{
            height: `${active ? bar.height : 6}px`,
            animationDelay: active ? `${bar.delay}s` : undefined,
          }}
        />
      ))}
    </div>
  );
}

function SignInGate({ demoEnabled }: { demoEnabled: boolean }) {
  const router = useRouter();
  const [demoPending, setDemoPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startDemo() {
    if (demoPending) return;
    setDemoPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ role: "editor" }),
      });
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        setError(data?.message || "Demo session is not available.");
        return;
      }
      notifySessionChange();
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setDemoPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Card className="mx-auto max-w-lg gap-4 rounded-xl py-0">
        <CardHeader className="px-6 pt-6 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-secondary">
            <Lock className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <CardTitle className="mt-1 font-serif-display text-xl">
            Editors can post to the wiki
          </CardTitle>
          <CardDescription>
            Sign in with an editor account to create posts and sub-posts.
            Members have view-only access by default.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-6 pb-6">
          <Button asChild className="w-full">
            <Link href="/login">Sign in</Link>
          </Button>
          {demoEnabled ? (
            <>
              <p className="mt-3 text-center text-xs text-muted-foreground">
                Or try a local demo account.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                onClick={() => void startDemo()}
                disabled={demoPending}
              >
                {demoPending ? "Starting demo…" : "Continue as demo Editor"}
              </Button>
            </>
          ) : null}
          {error ? (
            <p className="mt-3 text-center text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export function WikiEditorClient({
  mode,
  rooms,
  pages = [],
  page,
  initialEntryType,
  initialParentSlug,
  initialMode,
}: WikiEditorClientProps) {
  const router = useRouter();
  const { session, loading } = useHubSession();
  const { toast } = useToast();

  const [parentSlug, setParentSlug] = useState<string | null>(
    page ? (page.parentSlug ?? null) : (initialParentSlug ?? null),
  );
  const [relatedSlugs, setRelatedSlugs] = useState<string[]>(
    page?.relatedSlugs ?? [],
  );
  const [videoUrl, setVideoUrl] = useState<string | null>(page?.videoUrl ?? null);
  const [audioUrl, setAudioUrl] = useState<string | null>(page?.audioUrl ?? null);
  const [videoHighlights, setVideoHighlights] = useState<WikiHighlight[]>(
    page?.videoHighlights ?? [],
  );
  const [createMode, setCreateMode] = useState<CreateMode>(initialMode ?? "type");

  const [title, setTitle] = useState(page?.title ?? "");
  const [summary, setSummary] = useState(page?.summary ?? "");
  const [category, setCategory] = useState(page?.category ?? "guide");
  const [roomId, setRoomId] = useState(page?.roomId ?? NO_ROOM);
  const [requiredRole, setRequiredRole] = useState<HubRole>(
    page?.requiredRole ?? "viewer",
  );
  const [stewardContact, setStewardContact] = useState(page?.stewardContact ?? "");
  const [rules, setRules] = useState<string[]>(page?.rules ?? []);
  const [body, setBody] = useState(page?.markdownBody ?? "");
  const [bodyTab, setBodyTab] = useState("write");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Related posts panel (live Qdrant suggestions)
  const [relatedMatches, setRelatedMatches] = useState<RelatedMatchSummary[]>([]);
  const [relatedSource, setRelatedSource] = useState<
    "qdrant" | "sqlite-fallback" | null
  >(null);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [relatedError, setRelatedError] = useState<string | null>(null);
  const [relatedTouched, setRelatedTouched] = useState(false);
  const relatedRequestIdRef = useRef(0);

  // Media capture state
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceElapsed, setVoiceElapsed] = useState(0);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoRecording, setVideoRecording] = useState(false);
  const [videoElapsed, setVideoElapsed] = useState(0);
  const [analyzing, setAnalyzing] = useState<MediaMode | null>(null);
  const [mediaError, setMediaError] = useState<MediaErrorState | null>(null);
  const [mediaStatus, setMediaStatus] = useState<AnalysisStatus | null>(null);

  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);

  const videoFileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const videoTimerRef = useRef<number | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);

  const categoryOptions = useMemo(() => {
    if (CATEGORY_OPTIONS.some((option) => option.value === category)) {
      return CATEGORY_OPTIONS;
    }
    return [...CATEGORY_OPTIONS, { value: category, label: categoryLabel(category) }];
  }, [category]);

  const parentPage = useMemo(
    () => (parentSlug ? pages.find((candidate) => candidate.slug === parentSlug) : undefined),
    [pages, parentSlug],
  );

  // Revoke local preview object URLs when replaced or unmounted.
  useEffect(() => {
    return () => {
      if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    };
  }, [voicePreviewUrl]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  // Stop timers and camera/mic tracks on unmount.
  useEffect(() => {
    return () => {
      if (voiceTimerRef.current !== null) window.clearInterval(voiceTimerRef.current);
      if (videoTimerRef.current !== null) window.clearInterval(videoTimerRef.current);
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      videoStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // Debounced related-post suggestions as Title, Summary, or Body changes.
  useEffect(() => {
    const qTitle = title.trim();
    const qSummary = summary.trim();
    const qBody = body.trim();
    if (qTitle.length < 2 && qSummary.length < 2 && qBody.length < 2) return;
    const timer = window.setTimeout(() => {
      void checkRelated({ silent: true });
    }, 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, summary, body]);

  if (loading && !session) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="rounded-xl border border-border bg-sidebar p-6 text-center text-sm text-muted-foreground">
          Checking permissions…
        </div>
      </div>
    );
  }

  if (!session?.canEdit) {
    return <SignInGate demoEnabled={Boolean(session?.demoEnabled)} />;
  }

  function updateRule(index: number, value: string) {
    setRules((previous) =>
      previous.map((rule, current) => (current === index ? value : rule)),
    );
  }

  function removeRule(index: number) {
    setRules((previous) => previous.filter((_, current) => current !== index));
  }

  function toggleRelated(slug: string) {
    if (page?.slug === slug) return;
    setRelatedSlugs((previous) =>
      previous.includes(slug)
        ? previous.filter((item) => item !== slug)
        : [...previous, slug],
    );
  }

  function toggleParent(slug: string) {
    setParentSlug((current) => {
      if (current === slug) return null;
      // A parent is its own relation — avoid also listing it as a related pill.
      setRelatedSlugs((previous) => previous.filter((item) => item !== slug));
      return slug;
    });
  }

  function detachParent() {
    setParentSlug(null);
  }

  function labelForSlug(slug: string): string {
    if (page?.slug === slug) return page.title;
    return (
      relatedMatches.find((match) => match.slug === slug)?.title ??
      pages.find((candidate) => candidate.slug === slug)?.title ??
      slug
    );
  }

  async function checkRelated(options: { silent?: boolean } = {}) {
    const qTitle = title.trim();
    const qSummary = summary.trim();
    const qBody = body.trim();
    if (!qTitle && !qSummary && !qBody) {
      if (!options.silent) setRelatedError("Add a title, summary, or body first.");
      return;
    }
    const requestId = relatedRequestIdRef.current + 1;
    relatedRequestIdRef.current = requestId;
    setRelatedLoading(true);
    setRelatedError(null);
    try {
      const response = await fetch("/api/wiki/related", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          title: qTitle,
          summary: qSummary,
          content: qBody.slice(0, 4000),
          excludeSlug: page?.slug,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | (RelatedResponse & { message?: string })
        | null;
      if (!response.ok || !data) {
        throw new Error(data?.message || "Could not check related posts.");
      }
      if (requestId !== relatedRequestIdRef.current) return;
      setRelatedMatches(Array.isArray(data.matches) ? data.matches : []);
      setRelatedSource(data.source ?? null);
      setRelatedTouched(true);
    } catch (caught) {
      if (requestId !== relatedRequestIdRef.current) return;
      if (!options.silent) {
        setRelatedError(
          caught instanceof Error ? caught.message : "Could not check related posts.",
        );
      }
    } finally {
      if (requestId === relatedRequestIdRef.current) setRelatedLoading(false);
    }
  }

  function clearMediaErrorFor(mediaMode: MediaMode) {
    setMediaError((current) => (current?.mediaMode === mediaMode ? null : current));
  }

  function clearMediaStatusFor(mediaMode: MediaMode) {
    setMediaStatus((current) =>
      current?.mediaMode === mediaMode ? null : current,
    );
  }

  // -------------------------------------------------------------------------
  // Voice recording / upload
  // -------------------------------------------------------------------------

  async function startVoiceRecording() {
    if (voiceRecording) return;
    setMediaError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMediaError({
        mediaMode: "audio",
        message:
          "Microphone recording is not supported in this browser. Upload an audio file instead.",
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      voiceChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) voiceChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const mime =
          recorder.mimeType || voiceChunksRef.current[0]?.type || "audio/webm";
        const blob = new Blob(voiceChunksRef.current, { type: mime });
        const ext = mime.includes("mp4")
          ? "m4a"
          : mime.includes("ogg")
            ? "ogg"
            : mime.includes("wav")
              ? "wav"
              : "webm";
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, {
          type: mime,
        });
        setVoiceFile(file);
        setVoicePreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((track) => track.stop());
        voiceStreamRef.current = null;
        voiceRecorderRef.current = null;
        setVoiceRecording(false);
      };
      voiceRecorderRef.current = recorder;
      recorder.start();
      setVoiceRecording(true);
      setVoiceElapsed(0);
      const startedAt = Date.now();
      if (voiceTimerRef.current !== null) window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceElapsed(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);
    } catch (caught) {
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
      setMediaError({
        mediaMode: "audio",
        message:
          caught instanceof Error && caught.name === "NotAllowedError"
            ? "Microphone permission was denied."
            : "Could not start microphone recording.",
      });
    }
  }

  function stopVoiceRecording() {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    const recorder = voiceRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    setVoiceRecording(false);
  }

  function resetVoiceNote() {
    setVoiceFile(null);
    setVoicePreviewUrl(null);
    setVoiceElapsed(0);
    setAudioUrl(null);
    clearMediaErrorFor("audio");
    clearMediaStatusFor("audio");
  }

  function handleVoiceFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setVoiceFile(file);
    setVoicePreviewUrl(URL.createObjectURL(file));
    setVoiceElapsed(0);
    setAudioUrl(null);
    clearMediaErrorFor("audio");
    clearMediaStatusFor("audio");
    event.target.value = "";
  }

  // -------------------------------------------------------------------------
  // Video recording / upload
  // -------------------------------------------------------------------------

  async function startVideoRecording() {
    if (videoRecording) return;
    setMediaError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMediaError({
        mediaMode: "video",
        message:
          "Camera recording is not supported in this browser. Upload a video file instead.",
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
      videoStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      videoChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) videoChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const mime =
          recorder.mimeType || videoChunksRef.current[0]?.type || "video/webm";
        const blob = new Blob(videoChunksRef.current, { type: mime });
        const ext = mime.includes("mp4")
          ? "mp4"
          : mime.includes("quicktime")
            ? "mov"
            : "webm";
        const file = new File([blob], `walk-and-talk-${Date.now()}.${ext}`, {
          type: mime,
        });
        setVideoFile(file);
        setVideoPreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((track) => track.stop());
        videoStreamRef.current = null;
        videoRecorderRef.current = null;
        if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
        setVideoRecording(false);
      };
      videoRecorderRef.current = recorder;
      recorder.start();
      setVideoRecording(true);
      setVideoElapsed(0);
      const startedAt = Date.now();
      if (videoTimerRef.current !== null) window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = window.setInterval(() => {
        setVideoElapsed(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);
    } catch (caught) {
      videoStreamRef.current?.getTracks().forEach((track) => track.stop());
      videoStreamRef.current = null;
      setMediaError({
        mediaMode: "video",
        message:
          caught instanceof Error && caught.name === "NotAllowedError"
            ? "Camera or microphone permission was denied."
            : "Could not start camera recording.",
      });
    }
  }

  function stopVideoRecording() {
    if (videoTimerRef.current !== null) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    const recorder = videoRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    setVideoRecording(false);
  }

  function resetVideoNote() {
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoElapsed(0);
    setVideoUrl(null);
    setVideoHighlights([]);
    clearMediaErrorFor("video");
    clearMediaStatusFor("video");
  }

  function handleVideoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setVideoElapsed(0);
    setVideoUrl(null);
    setVideoHighlights([]);
    clearMediaErrorFor("video");
    clearMediaStatusFor("video");
    event.target.value = "";
  }

  // -------------------------------------------------------------------------
  // Highlight editing (inline chips before publish)
  // -------------------------------------------------------------------------

  function updateHighlight(index: number, patch: Partial<WikiHighlight>) {
    setVideoHighlights((previous) =>
      previous.map((highlight, current) =>
        current === index ? { ...highlight, ...patch } : highlight,
      ),
    );
  }

  function removeHighlight(index: number) {
    setVideoHighlights((previous) =>
      previous.filter((_, current) => current !== index),
    );
  }

  // -------------------------------------------------------------------------
  // AI analysis
  // -------------------------------------------------------------------------

  async function analyzeMedia(mediaMode: MediaMode) {
    const file = mediaMode === "audio" ? voiceFile : videoFile;
    if (!file || analyzing) return;
    setAnalyzing(mediaMode);
    setMediaError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mode", mediaMode);
      formData.append("entryType", parentSlug ? "thread" : "post");
      if (parentSlug) formData.append("parentSlug", parentSlug);
      const response = await fetch("/api/media/analyze", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json().catch(() => null)) as
        | (MediaAnalyzeResponse & { message?: string })
        | null;
      if (!response.ok || !data?.ok) {
        throw new Error(data?.message || "Could not analyze the media file.");
      }
      const draft = data.draft;
      if (!draft) throw new Error("Analysis returned no draft.");

      setTitle(draft.title ?? "");
      setSummary(draft.summary ?? "");
      setBody(draft.content_markdown ?? "");
      setCategory(draft.category || "general");
      setRoomId(draft.room_id || NO_ROOM);
      setRequiredRole(draft.required_role || "viewer");
      setRules(
        Array.isArray(draft.rules)
          ? draft.rules.filter((rule): rule is string => typeof rule === "string")
          : [],
      );

      if (mediaMode === "video") {
        setVideoUrl(data.videoUrl || data.mediaUrl);
        setAudioUrl(null);
        setVideoHighlights(
          Array.isArray(draft.video_highlights) ? draft.video_highlights : [],
        );
      } else {
        setAudioUrl(data.audioUrl || data.mediaUrl);
        setVideoUrl(null);
        setVideoHighlights([]);
      }

      setMediaStatus({
        mediaMode,
        aiMode: data.aiMode,
        notice: data.notice,
      });
      setRelatedMatches(
        Array.isArray(data.relatedMatches) ? data.relatedMatches : [],
      );
      setRelatedSource(data.relatedSource ?? null);
      setRelatedTouched(true);
      setRelatedError(null);

      toast(mediaMode === "video" ? "Video analyzed" : "Voice analyzed", {
        description:
          data.aiMode === "gemini"
            ? "Review the AI draft and highlights before publishing."
            : "A fallback draft is ready to review below.",
        variant: data.aiMode === "gemini" ? "success" : "default",
      });
    } catch (caught) {
      setMediaError({
        mediaMode,
        message:
          caught instanceof Error
            ? caught.message
            : "Could not analyze the media file.",
      });
    } finally {
      setAnalyzing(null);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/uploads", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json().catch(() => null)) as
        | (UploadResponse & { message?: string })
        | null;
      if (!response.ok || !data?.url) {
        throw new Error(data?.message || "Upload failed.");
      }
      const isImage =
        data.mimeType.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(data.filename);
      const label = file.name.replace(/[[\]()]/g, "").trim() || data.filename;
      const snippet = isImage
        ? `![${label}](${data.url})`
        : `[${label}](${data.url})`;
      setBody((previous) => {
        const trimmed = previous.replace(/\s+$/, "");
        return `${trimmed}${trimmed ? "\n\n" : ""}${snippet}\n`;
      });
      setBodyTab("write");
      toast("Attachment uploaded", {
        description: file.name,
        variant: "success",
      });
    } catch (caught) {
      setUploadError(
        caught instanceof Error ? caught.message : "Could not upload the file.",
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("A title is required.");
      return;
    }

    const resolvedEntryType: EntryType = parentSlug
      ? "thread"
      : mode === "edit" && page && (page.entryType === "wiki" || page.entryType === "blog")
        ? page.entryType
        : (initialEntryType && (initialEntryType === "wiki" || initialEntryType === "blog")
            ? initialEntryType
            : "post");

    setSaving(true);
    const payload = {
      title: trimmedTitle,
      summary: summary.trim(),
      category,
      roomId: roomId === NO_ROOM ? null : roomId,
      requiredRole,
      stewardContact: stewardContact.trim(),
      rules: rules.map((rule) => rule.trim()).filter(Boolean),
      markdownBody: body,
      status: "published",
      entryType: resolvedEntryType,
      parentSlug: parentSlug,
      relatedSlugs,
      videoUrl,
      audioUrl,
      videoHighlights,
    };

    const url =
      mode === "edit" && page
        ? `/api/wiki/${encodeURIComponent(page.slug)}`
        : "/api/wiki";
    const method = mode === "edit" ? "PATCH" : "POST";

    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as
        | { page?: { slug?: string }; message?: string }
        | null;
      if (!response.ok) {
        setError(data?.message || "Could not save the post.");
        setSaving(false);
        return;
      }
      const savedSlug = data?.page?.slug || page?.slug;
      toast(mode === "edit" ? "Changes saved" : "Published", {
        description: trimmedTitle,
        variant: "success",
      });
      if (savedSlug) {
        router.push(`/wiki/${savedSlug}`);
        router.refresh();
      } else {
        router.push("/");
        router.refresh();
      }
    } catch {
      setError("Could not reach the server.");
      setSaving(false);
    }
  }

  const cancelHref =
    mode === "edit" && page
      ? `/wiki/${page.slug}`
      : parentSlug
        ? `/wiki/${parentSlug}`
        : "/";

  const publishLabel =
    mode === "edit"
      ? "Save changes"
      : parentSlug
        ? "Publish Sub-post"
        : "Publish Post";

  const parentTitle =
    parentPage?.title ??
    relatedMatches.find((match) => match.slug === parentSlug)?.title ??
    parentSlug;

  const audioPreviewUrl = audioUrl ?? voicePreviewUrl;
  const videoPreviewUrlResolved = videoUrl ?? videoPreviewUrl;

  // -------------------------------------------------------------------------
  // Capture cards
  // -------------------------------------------------------------------------

  const voiceCard = (
    <section
      aria-label="Voice capture"
      className="rounded-2xl border border-border bg-card p-5 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sage/15 text-primary">
          <Mic className="size-4.5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-serif-display text-lg">Voice capture</h2>
          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            Record a voice memo or upload an audio file, then let AI draft the post
            for you.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {voiceRecording ? (
          <div className="rounded-xl border border-border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-heading">
                <span
                  className="size-2.5 animate-pulse rounded-full bg-terracotta"
                  aria-hidden="true"
                />
                Recording {formatTimestamp(voiceElapsed)}
              </span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={stopVoiceRecording}
              >
                <Square className="size-3.5 fill-current" aria-hidden="true" />
                Stop
              </Button>
            </div>
            <div className="mt-3">
              <Waveform active />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {voiceFile ? (
              <>
                <Button type="button" variant="outline" size="sm" onClick={resetVoiceNote}>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  Retake
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void analyzeMedia("audio")}
                  disabled={analyzing !== null}
                >
                  {analyzing === "audio" ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="size-3.5" aria-hidden="true" />
                  )}
                  {analyzing === "audio" ? "Generating…" : "Generate Post with AI"}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => void startVoiceRecording()}
              >
                <Mic className="size-3.5" aria-hidden="true" />
                Record from mic
              </Button>
            )}
            <input
              ref={voiceFileInputRef}
              type="file"
              accept="audio/*,.webm,.mp3,.m4a,.wav,.ogg"
              className="hidden"
              onChange={handleVoiceFileChange}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => voiceFileInputRef.current?.click()}
              disabled={voiceRecording || analyzing !== null}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              Upload audio file
            </Button>
          </div>
        )}

        {voiceFile && !voiceRecording ? (
          <p className="truncate text-xs text-muted-foreground">{voiceFile.name}</p>
        ) : !voiceRecording ? (
          <p className="text-xs text-muted-foreground">
            Record a voice memo or upload .webm, .mp3, .m4a, .wav, or .ogg.
          </p>
        ) : null}

        {mediaError?.mediaMode === "audio" ? (
          <p className="text-xs text-destructive" role="alert">
            {mediaError.message}
          </p>
        ) : null}

        {mediaStatus?.mediaMode === "audio" ? (
          <AnalysisBanner status={mediaStatus} />
        ) : null}

        {audioPreviewUrl ? (
          <VoiceNotePlayer
            audioUrl={audioPreviewUrl}
            title={voiceFile?.name ?? "Voice recording"}
          />
        ) : null}
      </div>
    </section>
  );

  const videoCard = (
    <section
      aria-label="Video capture"
      className="rounded-2xl border border-border bg-card p-5 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-glow/20 text-terracotta">
          <Video className="size-4.5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-serif-display text-lg">Walk-and-talk video</h2>
          <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            Record from your camera or upload a clip, then let AI draft the post and
            mark highlights.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {videoRecording ? (
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-black">
            <video
              ref={(element) => {
                liveVideoRef.current = element;
                if (element && videoStreamRef.current) {
                  element.srcObject = videoStreamRef.current;
                  void element.play().catch(() => {});
                }
              }}
              muted
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
            <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
              <span
                className="size-2 animate-pulse rounded-full bg-coral"
                aria-hidden="true"
              />
              REC {formatTimestamp(videoElapsed)}
            </span>
            <div className="absolute right-3 bottom-3">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={stopVideoRecording}
              >
                <Square className="size-3.5 fill-current" aria-hidden="true" />
                Stop
              </Button>
            </div>
          </div>
        ) : videoPreviewUrlResolved ? (
          <VideoHighlightPlayer
            videoUrl={videoPreviewUrlResolved}
            highlights={videoUrl ? videoHighlights : []}
            title={videoFile?.name ?? "Walk-and-talk preview"}
          />
        ) : null}

        {!videoRecording ? (
          <div className="flex flex-wrap items-center gap-2">
            {videoFile ? (
              <>
                <Button type="button" variant="outline" size="sm" onClick={resetVideoNote}>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  Retake
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void analyzeMedia("video")}
                  disabled={analyzing !== null}
                >
                  {analyzing === "video" ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="size-3.5" aria-hidden="true" />
                  )}
                  {analyzing === "video"
                    ? "Analyzing…"
                    : "Analyze Video & Highlight with AI"}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => void startVideoRecording()}
              >
                <Video className="size-3.5" aria-hidden="true" />
                Record from camera
              </Button>
            )}
            <input
              ref={videoFileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
              className="hidden"
              onChange={handleVideoFileChange}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => videoFileInputRef.current?.click()}
              disabled={videoRecording || analyzing !== null}
            >
              <Upload className="size-3.5" aria-hidden="true" />
              Upload video file
            </Button>
          </div>
        ) : null}

        {videoFile && !videoRecording ? (
          <p className="truncate text-xs text-muted-foreground">{videoFile.name}</p>
        ) : !videoRecording && !videoPreviewUrlResolved ? (
          <p className="text-xs text-muted-foreground">
            Record a walk-and-talk or upload .mp4, .webm, or .mov.
          </p>
        ) : null}

        {mediaError?.mediaMode === "video" ? (
          <p className="text-xs text-destructive" role="alert">
            {mediaError.message}
          </p>
        ) : null}

        {mediaStatus?.mediaMode === "video" ? (
          <AnalysisBanner status={mediaStatus} />
        ) : null}

        {videoHighlights.length > 0 ? (
          <div className="rounded-xl border border-border bg-background p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif-display text-sm">
                Edit / Remove Highlights
              </h3>
              <Badge variant="secondary" className="text-[11px]">
                {videoHighlights.length} highlight
                {videoHighlights.length === 1 ? "" : "s"}
              </Badge>
            </div>
            <ul className="mt-2.5 space-y-2">
              {videoHighlights.map((highlight, index) => (
                <li
                  key={`${highlight.start_sec}-${highlight.end_sec}-${index}`}
                  className="rounded-lg border border-border bg-card p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatTimestamp(highlight.start_sec)} –{" "}
                      {formatTimestamp(highlight.end_sec)}
                    </span>
                    <Input
                      value={highlight.label}
                      onChange={(event) =>
                        updateHighlight(index, { label: event.target.value })
                      }
                      placeholder="Highlight label"
                      aria-label={`Highlight ${index + 1} label`}
                      className="h-7 flex-1 text-xs"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => removeHighlight(index)}
                      aria-label={`Remove highlight ${index + 1}`}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                  <div className="mt-2 grid grid-cols-[1fr_1fr] gap-2 sm:grid-cols-[80px_80px_1fr]">
                    <Input
                      type="number"
                      step={0.1}
                      min={0}
                      value={highlight.start_sec}
                      onChange={(event) =>
                        updateHighlight(index, {
                          start_sec: Number(event.target.value) || 0,
                        })
                      }
                      aria-label={`Highlight ${index + 1} start seconds`}
                      className="h-7 text-xs"
                    />
                    <Input
                      type="number"
                      step={0.1}
                      min={0}
                      value={highlight.end_sec}
                      onChange={(event) =>
                        updateHighlight(index, {
                          end_sec: Number(event.target.value) || 0,
                        })
                      }
                      aria-label={`Highlight ${index + 1} end seconds`}
                      className="h-7 text-xs"
                    />
                    <Input
                      value={highlight.note ?? ""}
                      onChange={(event) =>
                        updateHighlight(index, { note: event.target.value })
                      }
                      placeholder="Note (optional)"
                      aria-label={`Highlight ${index + 1} note`}
                      className="col-span-2 h-7 text-xs sm:col-span-1"
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );

  // -------------------------------------------------------------------------
  // Draft editor
  // -------------------------------------------------------------------------

  const draftEditor = (
    <section
      aria-label="Post draft"
      className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"
    >
      <div className="space-y-2">
        <label
          htmlFor="page-title"
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          Title
        </label>
        <Input
          id="page-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Post title"
          required
          className="editor-title-input h-12 border-border bg-background px-3.5 text-xl sm:text-2xl"
        />
      </div>

      <div className="space-y-2">
        <label
          htmlFor="page-summary"
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          Summary
        </label>
        <Textarea
          id="page-summary"
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
          placeholder="One or two sentences shown in the directory and related matches."
          rows={2}
          className="min-h-[64px] bg-background"
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="page-body"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Body
          </label>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*,.glb"
              className="hidden"
              onChange={(event) => void handleFileChange(event)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Paperclip aria-hidden="true" />
              )}
              {uploading ? "Uploading…" : "Attach photo / file"}
            </Button>
          </div>
        </div>
        {uploadError ? (
          <p className="text-sm text-destructive" role="alert">
            {uploadError}
          </p>
        ) : null}

        <Tabs value={bodyTab} onValueChange={setBodyTab}>
          <TabsList>
            <TabsTrigger value="write">Write</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
          <TabsContent value="write">
            <Textarea
              id="page-body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Write the post in Markdown. Use ## for sections and ### for subsections."
              className="min-h-[360px] bg-background font-mono text-sm leading-relaxed"
              aria-label="Post body in Markdown"
            />
          </TabsContent>
          <TabsContent value="preview">
            <div className="min-h-[360px] rounded-lg border border-border bg-background p-4">
              {body.trim() ? (
                <Markdown source={body} className="max-w-none break-words" />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing to preview yet.
                </p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <div className="space-y-2 border-t border-border pt-5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Rules &amp; key points
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRules((previous) => [...previous, ""])}
          >
            <Plus aria-hidden="true" />
            Add rule
          </Button>
        </div>
        {rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rules added yet. Add short, actionable key points for visitors.
          </p>
        ) : (
          <div className="space-y-2">
            {rules.map((rule, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  value={rule}
                  onChange={(event) => updateRule(index, event.target.value)}
                  placeholder={`Rule or key point ${index + 1}`}
                  aria-label={`Rule ${index + 1}`}
                  className="bg-background"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeRule(index)}
                  aria-label={`Remove rule ${index + 1}`}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1180px] overflow-x-hidden">
      <header className="mb-6 border-b border-border pb-4">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {mode === "edit"
            ? "Edit post"
            : parentSlug
              ? "New sub-post"
              : "New post"}
        </p>
        <h1 className="mt-1 font-serif-display text-2xl leading-tight break-words sm:text-3xl">
          {mode === "edit"
            ? `Edit ${page?.title ?? "post"}`
            : parentSlug
              ? "Add a sub-post"
              : "Create a post"}
        </h1>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)}>
        <div className="grid min-w-0 grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* Left column — main creation & editor surface */}
          <div className="min-w-0 max-w-full space-y-5">
            {parentSlug ? (
              <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-secondary/60 px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  <MessagesSquare
                    className="size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="text-muted-foreground">Adding sub-post under</span>
                  <Link
                    href={`/wiki/${parentSlug}`}
                    className="min-w-0 max-w-full truncate font-medium text-heading no-underline transition-colors hover:text-primary"
                  >
                    {parentTitle}
                  </Link>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={detachParent}
                  className="w-full sm:w-auto"
                >
                  Detach as standalone post
                </Button>
              </div>
            ) : null}

            {mode === "create" ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Creation mode"
                  className="no-scrollbar inline-flex max-w-full items-center gap-1 self-start overflow-x-auto rounded-full border border-border bg-secondary/60 p-1"
                >
                  {MODE_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    const active = createMode === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setCreateMode(option.value)}
                        className={cn(
                          "relative inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors sm:min-h-0 sm:px-4",
                          active
                            ? "text-primary-foreground"
                            : "text-muted-foreground hover:text-heading",
                        )}
                      >
                        {active ? (
                          <motion.span
                            layoutId="composer-mode-pill"
                            className="absolute inset-0 rounded-full bg-primary shadow-sm"
                            transition={{ duration: 0.2, ease: "easeOut" }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <Icon className="relative z-10 size-4" aria-hidden="true" />
                        <span className="relative z-10">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {createMode === "type"
                    ? "Write directly in Markdown below."
                    : createMode === "voice"
                      ? "Speak your post and let AI draft it."
                      : "Walk and talk, then review AI highlights."}
                </p>
              </div>
            ) : null}

            {mode === "create" && createMode === "voice" ? voiceCard : null}
            {mode === "create" && createMode === "video" ? videoCard : null}

            {mode === "edit" && (videoUrl || audioUrl) ? (
              <div className="space-y-4">
                {videoUrl ? (
                  <VideoHighlightPlayer
                    videoUrl={videoUrl}
                    highlights={videoHighlights}
                    title="Walk-and-talk video"
                  />
                ) : null}
                {audioUrl ? <VoiceNotePlayer audioUrl={audioUrl} /> : null}
              </div>
            ) : null}

            {draftEditor}
          </div>

          {/* Right column — Connect & Publish rail */}
          <aside className="min-w-0 space-y-5 lg:sticky lg:top-20 lg:self-start">
            <Card className="gap-3 rounded-2xl border border-border bg-card py-4 shadow-sm">
              <CardHeader className="gap-1 px-4">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 font-serif-display text-base">
                    <Link2 className="size-4 text-primary" aria-hidden="true" />
                    Connect to the Wiki
                  </CardTitle>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0"
                    onClick={() => void checkRelated()}
                    disabled={
                      relatedLoading ||
                      (!title.trim() && !summary.trim() && !body.trim())
                    }
                    aria-label="Refresh related posts"
                    title="Refresh related posts"
                  >
                    {relatedLoading ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw aria-hidden="true" />
                    )}
                  </Button>
                </div>
                <CardDescription className="text-xs">
                  Live semantic matches from existing posts. Attach as a sub-post or
                  link them as related.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 px-4">
                {relatedSource ? (
                  <p className="text-[11px] text-muted-foreground">
                    {relatedSource === "qdrant"
                      ? "Live Qdrant semantic related posts"
                      : "Keyword fallback matches"}
                  </p>
                ) : null}

                {relatedSlugs.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Linked related posts
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {relatedSlugs.map((slug) => (
                        <Badge
                          key={slug}
                          variant="secondary"
                          className="gap-1 pr-1 text-xs font-normal"
                        >
                          {labelForSlug(slug)}
                          <button
                            type="button"
                            onClick={() => toggleRelated(slug)}
                            className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                            aria-label={`Remove related link ${labelForSlug(slug)}`}
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  </div>
                ) : null}

                {relatedError ? (
                  <p className="text-xs text-destructive" role="alert">
                    {relatedError}
                  </p>
                ) : null}

                {relatedMatches.length > 0 ? (
                  <ul className="space-y-2">
                    {relatedMatches.map((match) => {
                      const isParent = parentSlug === match.slug;
                      const isLinked = relatedSlugs.includes(match.slug);
                      const percent = Math.round(
                        Math.max(0, Math.min(1, match.score)) * 100,
                      );
                      return (
                        <li
                          key={match.slug}
                          className={cn(
                            "rounded-xl border p-3 transition-colors",
                            isParent
                              ? "border-primary/50 bg-primary/5"
                              : "border-border bg-background",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <a
                              href={`/wiki/${match.slug}`}
                              target="_blank"
                              rel="noreferrer"
                              className="min-w-0 truncate text-sm font-medium text-heading no-underline transition-colors hover:text-primary"
                            >
                              {match.title}
                            </a>
                            <Badge
                              variant="secondary"
                              className="shrink-0 text-[10px] font-normal"
                            >
                              {percent}%
                            </Badge>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className="text-[10px] font-normal capitalize"
                            >
                              {categoryLabel(match.category)}
                            </Badge>
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {match.summary || match.matchReason}
                          </p>
                          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant={isParent ? "default" : "outline"}
                              className="h-7 px-2 text-xs"
                              onClick={() => toggleParent(match.slug)}
                              aria-pressed={isParent}
                            >
                              {isParent ? (
                                <Check className="size-3.5" aria-hidden="true" />
                              ) : (
                                <MessagesSquare className="size-3.5" aria-hidden="true" />
                              )}
                              Make sub-post
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant={isLinked ? "secondary" : "outline"}
                              className={cn(
                                "h-7 px-2 text-xs",
                                isLinked &&
                                  "border-primary/40 bg-primary/10 text-primary",
                              )}
                              onClick={() => toggleRelated(match.slug)}
                              aria-pressed={isLinked}
                            >
                              {isLinked ? (
                                <Check className="size-3.5" aria-hidden="true" />
                              ) : (
                                <Link2 className="size-3.5" aria-hidden="true" />
                              )}
                              Link related
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {relatedTouched && !relatedLoading
                      ? "No closely related posts found yet."
                      : "Start typing a title, summary, or body to see related posts."}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card className="gap-3 rounded-2xl border border-border bg-card py-4 shadow-sm">
              <CardHeader className="gap-1 px-4">
                <CardTitle className="font-serif-display text-base">
                  Placement &amp; Access
                </CardTitle>
                <CardDescription className="text-xs">
                  Where this post lives and who can read it.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3.5 px-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="page-space"
                    className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  >
                    Space / room
                  </label>
                  <Select value={roomId} onValueChange={setRoomId}>
                    <SelectTrigger id="page-space" className="w-full bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_ROOM}>No specific space</SelectItem>
                      {rooms.map((room) => (
                        <SelectItem key={room.id} value={room.id}>
                          {room.name}
                          {room.zoneType === "outdoor" ? " (outdoor)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="page-category"
                    className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  >
                    Category
                  </label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger id="page-category" className="w-full bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {categoryOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="page-access"
                    className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  >
                    Access role
                  </label>
                  <Select
                    value={requiredRole}
                    onValueChange={(value) => setRequiredRole(value as HubRole)}
                  >
                    <SelectTrigger id="page-access" className="w-full bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ACCESS_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="page-steward"
                    className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  >
                    Steward
                  </label>
                  <Input
                    id="page-steward"
                    value={stewardContact}
                    onChange={(event) => setStewardContact(event.target.value)}
                    placeholder="@commons-hosts"
                    className="bg-background"
                  />
                </div>

                {error ? (
                  <div
                    className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                    role="alert"
                  >
                    {error}
                  </div>
                ) : null}

                <Button type="submit" size="lg" className="w-full" disabled={saving}>
                  {saving ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : null}
                  {saving ? "Saving…" : publishLabel}
                </Button>
                <Button asChild variant="ghost" size="sm" className="w-full">
                  <Link href={cancelHref}>Cancel</Link>
                </Button>
              </CardContent>
            </Card>
          </aside>
        </div>
      </form>
    </div>
  );
}
