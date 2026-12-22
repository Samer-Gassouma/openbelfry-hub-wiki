"use client";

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

interface WikiEditorClientProps {
  mode: "create" | "edit";
  rooms: Room[];
  pages?: WikiPage[];
  page?: WikiPage;
  initialEntryType?: EntryType;
  initialParentSlug?: string | null;
}

const ACCESS_OPTIONS: Array<{ value: HubRole; label: string }> = [
  { value: "viewer", label: "Open to all" },
  { value: "member", label: "Members" },
  { value: "host", label: "Host approval" },
  { value: "admin", label: "Admins" },
];

const ENTRY_TYPE_OPTIONS: Array<{ value: EntryType; label: string }> = [
  { value: "wiki", label: "Wiki Page" },
  { value: "blog", label: "Blog Post" },
  { value: "thread", label: "Thread" },
];

const NO_ROOM = "__none__";
const NO_PARENT = "__none__";

type MediaMode = "audio" | "video";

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
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed",
        isGemini
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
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
        body: JSON.stringify({ role: "member" }),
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
      <Card className="mx-auto max-w-lg gap-4 py-0">
        <CardHeader className="px-6 pt-6 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-secondary">
            <Lock className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <CardTitle className="mt-1 text-lg">Members can edit the wiki</CardTitle>
          <CardDescription>
            Sign in with a Belfry member account to create and edit wiki pages.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-6 pb-6">
          <Button asChild className="w-full">
            <a href="/api/auth/login">Sign in with Belfry</a>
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
                {demoPending ? "Starting demo…" : "Continue as demo Member"}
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
}: WikiEditorClientProps) {
  const router = useRouter();
  const { session, loading } = useHubSession();
  const { toast } = useToast();

  const [entryType, setEntryType] = useState<EntryType>(
    page?.entryType ?? initialEntryType ?? "wiki",
  );
  const [parentSlug, setParentSlug] = useState<string>(
    page ? (page.parentSlug ?? NO_PARENT) : (initialParentSlug ?? NO_PARENT),
  );
  const [relatedSlugs, setRelatedSlugs] = useState<string[]>(
    page?.relatedSlugs ?? [],
  );
  const [videoUrl, setVideoUrl] = useState<string | null>(page?.videoUrl ?? null);
  const [audioUrl, setAudioUrl] = useState<string | null>(page?.audioUrl ?? null);
  const [videoHighlights, setVideoHighlights] = useState<WikiHighlight[]>(
    page?.videoHighlights ?? [],
  );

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
  const [inputMethod, setInputMethod] = useState("write");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Related pages panel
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

  const parentOptions = useMemo(() => {
    const options = pages
      .filter(
        (candidate) =>
          candidate.entryType === "wiki" && candidate.slug !== page?.slug,
      )
      .map((candidate) => ({ slug: candidate.slug, title: candidate.title }));
    if (
      parentSlug !== NO_PARENT &&
      !options.some((option) => option.slug === parentSlug)
    ) {
      const match = relatedMatches.find((candidate) => candidate.slug === parentSlug);
      options.push({ slug: parentSlug, title: match?.title ?? parentSlug });
    }
    return options;
  }, [pages, page?.slug, parentSlug, relatedMatches]);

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

  // Debounced related-page suggestions when the title or summary changes.
  useEffect(() => {
    const qTitle = title.trim();
    const qSummary = summary.trim();
    if (qTitle.length < 2 && qSummary.length < 2) return;
    const timer = window.setTimeout(() => {
      void checkRelated({ silent: true });
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, summary]);

  if (loading && !session) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center text-sm text-muted-foreground">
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

  function postAsThread(slug: string) {
    setEntryType("thread");
    setParentSlug(slug);
  }

  function labelForSlug(slug: string): string {
    if (page?.slug === slug) return page.title;
    return (
      relatedMatches.find((match) => match.slug === slug)?.title ??
      parentOptions.find((option) => option.slug === slug)?.title ??
      slug
    );
  }

  async function checkRelated(options: { silent?: boolean } = {}) {
    const qTitle = title.trim();
    const qSummary = summary.trim();
    if (!qTitle && !qSummary) {
      if (!options.silent) setRelatedError("Add a title or summary first.");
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
          content: body.slice(0, 4000),
          excludeSlug: page?.slug,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | (RelatedResponse & { message?: string })
        | null;
      if (!response.ok || !data) {
        throw new Error(data?.message || "Could not check related pages.");
      }
      if (requestId !== relatedRequestIdRef.current) return;
      setRelatedMatches(Array.isArray(data.matches) ? data.matches : []);
      setRelatedSource(data.source ?? null);
      setRelatedTouched(true);
    } catch (caught) {
      if (requestId !== relatedRequestIdRef.current) return;
      if (!options.silent) {
        setRelatedError(
          caught instanceof Error ? caught.message : "Could not check related pages.",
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
      formData.append("entryType", entryType);
      if (entryType === "thread" && parentSlug !== NO_PARENT) {
        formData.append("parentSlug", parentSlug);
      }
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
            ? "Review the AI draft below before publishing."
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
      entryType,
      parentSlug:
        entryType === "thread" && parentSlug !== NO_PARENT ? parentSlug : null,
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
        setError(data?.message || "Could not save the page.");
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
      : entryType === "thread" && parentSlug !== NO_PARENT
        ? `/wiki/${parentSlug}`
        : entryType === "blog"
          ? "/feed"
          : "/";

  const publishLabel =
    entryType === "blog"
      ? "Publish blog post"
      : entryType === "thread"
        ? "Publish thread"
        : "Publish page";

  const audioPreviewUrl = audioUrl ?? voicePreviewUrl;
  const videoPreviewUrlResolved = videoUrl ?? videoPreviewUrl;

  const formFields = (
    <div className="space-y-6">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="page-title" className="text-sm font-medium text-foreground">
            Title
          </label>
          <Input
            id="page-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Page title"
            required
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="page-summary" className="text-sm font-medium text-foreground">
            Summary
          </label>
          <Textarea
            id="page-summary"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder="One or two sentences shown in the directory and search results."
            rows={2}
            className="min-h-[60px]"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="page-category" className="text-sm font-medium text-foreground">
            Category
          </label>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger id="page-category" className="w-full">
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
          <label htmlFor="page-space" className="text-sm font-medium text-foreground">
            Space / room
          </label>
          <Select value={roomId} onValueChange={setRoomId}>
            <SelectTrigger id="page-space" className="w-full">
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
          <label htmlFor="page-access" className="text-sm font-medium text-foreground">
            Access role
          </label>
          <Select
            value={requiredRole}
            onValueChange={(value) => setRequiredRole(value as HubRole)}
          >
            <SelectTrigger id="page-access" className="w-full">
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
          <label htmlFor="page-steward" className="text-sm font-medium text-foreground">
            Steward
          </label>
          <Input
            id="page-steward"
            value={stewardContact}
            onChange={(event) => setStewardContact(event.target.value)}
            placeholder="@hub-hosts"
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-sm font-medium text-foreground">
            Rules &amp; key points
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRules((previous) => [...previous, ""])}
          >
            <Plus />
            Add rule
          </Button>
        </div>
        {rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rules added yet. Add short, actionable points for visitors.
          </p>
        ) : (
          <div className="space-y-2">
            {rules.map((rule, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  value={rule}
                  onChange={(event) => updateRule(index, event.target.value)}
                  placeholder={`Rule ${index + 1}`}
                  aria-label={`Rule ${index + 1}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeRule(index)}
                  aria-label={`Remove rule ${index + 1}`}
                >
                  <X />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-sm font-medium text-foreground">Body</label>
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
              {uploading ? <Loader2 className="animate-spin" /> : <Paperclip />}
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
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Write your page in Markdown. Use ## for sections and ### for subsections."
              className="min-h-[360px] font-mono text-sm leading-relaxed"
              aria-label="Page body in Markdown"
            />
          </TabsContent>
          <TabsContent value="preview">
            <div className="min-h-[360px] rounded-md border border-border bg-background p-4">
              {body.trim() ? (
                <Markdown source={body} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing to preview yet.
                </p>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <div className="space-y-2 border-t border-border pt-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Link2 className="size-4 text-muted-foreground" aria-hidden="true" />
              Related existing wiki pages
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Suggestions appear as you type, or check manually. Use them to pick
              a thread parent or link related pages.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void checkRelated()}
            disabled={relatedLoading || (!title.trim() && !summary.trim())}
          >
            {relatedLoading ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-3.5" aria-hidden="true" />
            )}
            Check related pages
          </Button>
        </div>

        {relatedSource ? (
          <p className="text-[11px] text-muted-foreground">
            Results via{" "}
            {relatedSource === "qdrant"
              ? "Qdrant semantic search"
              : "keyword fallback"}
          </p>
        ) : null}

        {relatedSlugs.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Linked:</span>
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
        ) : null}

        {relatedError ? (
          <p className="text-xs text-destructive" role="alert">
            {relatedError}
          </p>
        ) : null}

        {relatedMatches.length > 0 ? (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {relatedMatches.map((match) => {
              const isParent = entryType === "thread" && parentSlug === match.slug;
              const isLinked = relatedSlugs.includes(match.slug);
              const percent = Math.round(Math.max(0, Math.min(1, match.score)) * 100);
              return (
                <li
                  key={match.slug}
                  className="flex flex-col gap-2 bg-card p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a
                        href={`/wiki/${match.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate text-sm font-medium text-brand hover:underline"
                      >
                        {match.title}
                      </a>
                      <Badge variant="secondary" className="text-[11px]">
                        {percent}% match
                      </Badge>
                      <Badge variant="outline" className="text-[11px] capitalize">
                        {match.entryType}
                      </Badge>
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {match.matchReason}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={isParent ? "default" : "outline"}
                      className="h-7 px-2 text-xs"
                      onClick={() => postAsThread(match.slug)}
                      aria-pressed={isParent}
                    >
                      {isParent ? (
                        <Check className="size-3.5" aria-hidden="true" />
                      ) : (
                        <MessagesSquare className="size-3.5" aria-hidden="true" />
                      )}
                      Post as Thread on this page
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={isLinked ? "secondary" : "outline"}
                      className="h-7 px-2 text-xs"
                      onClick={() => toggleRelated(match.slug)}
                      aria-pressed={isLinked}
                    >
                      {isLinked ? (
                        <Check className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Link2 className="size-3.5" aria-hidden="true" />
                      )}
                      Link as Related
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            {relatedTouched && !relatedLoading
              ? "No closely related pages found yet."
              : "Start with a title or summary to see related pages."}
          </p>
        )}
      </div>
    </div>
  );

  const voiceCard = (
    <Card className="gap-4 rounded-lg border border-border bg-card py-5 shadow-none">
      <CardHeader className="gap-1 px-5">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Mic className="size-4 text-muted-foreground" aria-hidden="true" />
          Voice note
        </CardTitle>
        <CardDescription>
          Record directly from your microphone or upload an audio file, then let AI
          draft the page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 px-5">
        <div className="flex flex-wrap items-center gap-2">
          {voiceRecording ? (
            <>
              <span className="inline-flex items-center gap-2 rounded-md border border-border bg-muted/60 px-3 py-1.5 text-sm font-medium text-foreground">
                <span
                  className="size-2 animate-pulse rounded-full bg-red-500"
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
            </>
          ) : voiceFile ? (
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
                {analyzing === "audio" ? "Analyzing…" : "Analyze Voice with AI"}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void startVoiceRecording()}
            >
              <Mic className="size-3.5" aria-hidden="true" />
              Record from microphone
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
      </CardContent>
    </Card>
  );

  const videoCard = (
    <Card className="gap-4 rounded-lg border border-border bg-card py-5 shadow-none">
      <CardHeader className="gap-1 px-5">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Video className="size-4 text-muted-foreground" aria-hidden="true" />
          Video walk-and-talk
        </CardTitle>
        <CardDescription>
          Record from your camera or upload a clip, then let AI transcribe it, draft
          the page, and mark highlights.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 px-5">
        <div className="flex flex-wrap items-center gap-2">
          {videoRecording ? (
            <>
              <span className="inline-flex items-center gap-2 rounded-md border border-border bg-muted/60 px-3 py-1.5 text-sm font-medium text-foreground">
                <span
                  className="size-2 animate-pulse rounded-full bg-red-500"
                  aria-hidden="true"
                />
                Recording {formatTimestamp(videoElapsed)}
              </span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={stopVideoRecording}
              >
                <Square className="size-3.5 fill-current" aria-hidden="true" />
                Stop
              </Button>
            </>
          ) : videoFile ? (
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
                {analyzing === "video" ? "Analyzing…" : "Analyze Video with AI"}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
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

        {videoRecording ? (
          <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-border bg-black">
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
                className="size-2 animate-pulse rounded-full bg-red-500"
                aria-hidden="true"
              />
              REC {formatTimestamp(videoElapsed)}
            </span>
          </div>
        ) : videoPreviewUrlResolved ? (
          <VideoHighlightPlayer
            videoUrl={videoPreviewUrlResolved}
            highlights={videoUrl ? videoHighlights : []}
            title={videoFile?.name ?? "Walk-and-talk preview"}
          />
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
      </CardContent>
    </Card>
  );

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-6 border-b border-border pb-4">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {mode === "edit" ? "Edit page" : "New entry"}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
          {mode === "edit"
            ? `Edit ${page?.title ?? "page"}`
            : entryType === "blog"
              ? "Create a blog post"
              : entryType === "thread"
                ? "Create a thread"
                : "Create a wiki page"}
        </h1>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-6">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-foreground">Entry type</span>
            <Tabs
              value={entryType}
              onValueChange={(value) => setEntryType(value as EntryType)}
            >
              <TabsList>
                {ENTRY_TYPE_OPTIONS.map((option) => (
                  <TabsTrigger key={option.value} value={option.value} className="px-3">
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>

          {entryType === "thread" ? (
            <div className="space-y-1.5">
              <label htmlFor="page-parent" className="text-sm font-medium text-foreground">
                Parent wiki page
              </label>
              <Select value={parentSlug} onValueChange={setParentSlug}>
                <SelectTrigger id="page-parent" className="w-full">
                  <SelectValue placeholder="Select a parent page" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PARENT}>No parent page</SelectItem>
                  {parentOptions.map((option) => (
                    <SelectItem key={option.slug} value={option.slug}>
                      {option.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Threads show up on the parent page&apos;s Threads tab.
              </p>
            </div>
          ) : null}
        </div>

        {mode === "create" ? (
          <Tabs value={inputMethod} onValueChange={setInputMethod} className="gap-4">
            <TabsList>
              <TabsTrigger value="write" className="px-3">
                <PenLine aria-hidden="true" />
                Write
              </TabsTrigger>
              <TabsTrigger value="voice" className="px-3">
                <Mic aria-hidden="true" />
                Voice / Mic
              </TabsTrigger>
              <TabsTrigger value="video" className="px-3">
                <Video aria-hidden="true" />
                Video Walk-and-Talk
              </TabsTrigger>
            </TabsList>
            <TabsContent value="write">{formFields}</TabsContent>
            <TabsContent value="voice" className="space-y-5">
              {voiceCard}
              {formFields}
            </TabsContent>
            <TabsContent value="video" className="space-y-5">
              {videoCard}
              {formFields}
            </TabsContent>
          </Tabs>
        ) : (
          <>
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
            {formFields}
          </>
        )}

        {error ? (
          <div
            className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            role="alert"
          >
            {error}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <Button asChild variant="outline">
            <Link href={cancelHref}>Cancel</Link>
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {saving ? "Saving…" : mode === "edit" ? "Save changes" : publishLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
