"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  Clock,
  FileText,
  Images,
  Info,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Paperclip,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
  Video,
} from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { formatTimestamp, type UploadResponse } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { Markdown } from "./Markdown";
import {
  postJobError,
  postJobInputMediaUrl,
  postJobResult,
  postJobStageLabel,
  usePostJobs,
  type PostJob,
  type PostJobResult,
  type RelatedPostItem,
  type VideoFrameItem,
} from "./PostJobsContext";
import { useToast } from "./Toast";
import { Button } from "./ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./ui/card";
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

export type ComposerTab = "text" | "voice" | "video";

type VoiceStatus = "idle" | "recording" | "paused" | "ready";
type VideoStatus = "idle" | "recording" | "ready";

interface SmartPostComposerProps {
  rooms: Room[];
  pages?: WikiPage[];
  initialMode?: ComposerTab;
  initialParentSlug?: string | null;
}

interface CuratorSpace {
  id: string;
  name: string;
  description?: string;
  zoneType?: string;
  color?: string;
}

interface CuratorCategory {
  id: string;
  name: string;
  slug: string;
  description?: string;
  spaceId?: string | null;
  color?: string;
  icon?: string;
}

interface CuratorClassification {
  space: CuratorSpace;
  category: CuratorCategory;
  spaceAction: "assign" | "create" | "edit";
  categoryAction: "assign" | "create" | "edit";
  reasoning: string;
  modelUsed: string;
  applied?: boolean;
}

interface AssistResponse {
  title: string;
  summary: string;
  related_posts: RelatedPostItem[];
}

interface UploadedImage {
  url: string;
  filename: string;
  mimeType: string;
  name: string;
}

const NO_SPACE = "__none__";
const NO_CATEGORY = "__none__";

const TAB_OPTIONS: Array<{
  value: ComposerTab;
  label: string;
  icon: typeof PenLine;
}> = [
  { value: "text", label: "Text", icon: PenLine },
  { value: "voice", label: "Voice", icon: Mic },
  { value: "video", label: "Video", icon: Video },
];

const TAB_HINTS: Record<ComposerTab, string> = {
  text: "Write directly in Markdown with smart suggestions.",
  voice: "Speak your post and transform the recording into a draft.",
  video: "Walk and talk, then review annotated screenshots and captions.",
};

function fallbackSlug(value: string): string {
  return (
    value
      .replace(/^cat-/, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "general"
  );
}

function VoiceWaveform({ active }: { active: boolean }) {
  const bars = useMemo(
    () =>
      Array.from({ length: 28 }, (_, index) => ({
        height: 10 + ((index * 7) % 26),
        delay: ((index * 11) % 9) * 0.08,
      })),
    [],
  );
  return (
    <div className="flex h-12 items-center justify-center gap-1" aria-hidden="true">
      {bars.map((bar, index) => (
        <span
          key={index}
          className={cn(
            "w-1 rounded-full bg-primary/70 transition-[height] duration-200",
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
      <Card className="mx-auto max-w-lg gap-4 rounded-xl py-0">
        <CardHeader className="px-6 pt-6 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-secondary">
            <Lock className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <CardTitle className="mt-1 font-serif-display text-xl">
            Members can post to the wiki
          </CardTitle>
          <CardDescription>
            Sign in with a Belfry member account to create posts and sub-posts.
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

export function SmartPostComposer({
  rooms,
  pages = [],
  initialMode,
  initialParentSlug,
}: SmartPostComposerProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const jobIdParam = searchParams.get("jobId");
  const { session, loading: sessionLoading } = useHubSession();
  const { toast } = useToast();
  const {
    trackJob,
    markSeen,
    requestNotificationPermission,
  } = usePostJobs();

  // Mode / structure
  const [activeTab, setActiveTab] = useState<ComposerTab>(initialMode ?? "text");
  const [parentSlug, setParentSlug] = useState<string | null>(
    initialParentSlug ?? null,
  );

  // Curator categories
  const [categories, setCategories] = useState<CuratorCategory[]>([]);

  // Shared draft form
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [bodyTab, setBodyTab] = useState("write");
  const [roomId, setRoomId] = useState<string>(NO_SPACE);
  const [categoryId, setCategoryId] = useState<string>(NO_CATEGORY);
  const spaceTouchedRef = useRef(false);
  const categoryTouchedRef = useRef(false);
  const [relatedSlugs, setRelatedSlugs] = useState<string[]>([]);
  const [relatedSuggestions, setRelatedSuggestions] = useState<RelatedPostItem[]>(
    [],
  );
  const [uploadedImages, setUploadedImages] = useState<UploadedImage[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Local curator classification
  const [curatorSuggestion, setCuratorSuggestion] =
    useState<CuratorClassification | null>(null);
  const [curatorLoading, setCuratorLoading] = useState(false);
  const [curatorError, setCuratorError] = useState<string | null>(null);
  const curatorRequestIdRef = useRef(0);

  // Smart assist
  const [assistLoading, setAssistLoading] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [assistResult, setAssistResult] = useState<AssistResponse | null>(null);

  // Publishing
  const [saving, setSaving] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  // Background job state
  const [activeJob, setActiveJob] = useState<PostJob | null>(null);
  const [hydratedJobId, setHydratedJobId] = useState<string | null>(null);
  const [jobLoadError, setJobLoadError] = useState<string | null>(null);
  const [jobActionError, setJobActionError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const consumedJobIdRef = useRef<string | null>(null);

  // Hydrated media / extras from a finished job
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [transcript, setTranscript] = useState("");
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [frames, setFrames] = useState<VideoFrameItem[]>([]);

  // Voice capture
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("idle");
  const [voiceElapsed, setVoiceElapsed] = useState(0);
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceSubmitting, setVoiceSubmitting] = useState(false);
  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);
  const voicePausedRef = useRef(false);

  // Video capture
  const [videoStatus, setVideoStatus] = useState<VideoStatus>("idle");
  const [videoElapsed, setVideoElapsed] = useState(0);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoSubmitting, setVideoSubmitting] = useState(false);
  const videoFileInputRef = useRef<HTMLInputElement | null>(null);
  const videoCaptureInputRef = useRef<HTMLInputElement | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const videoTimerRef = useRef<number | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/categories", {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) return;
        const data = (await response.json().catch(() => null)) as
          | { categories?: CuratorCategory[] }
          | null;
        if (!cancelled && Array.isArray(data?.categories)) {
          setCategories(data.categories);
        }
      } catch {
        // Categories remain empty; the curator can still create one on publish.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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

  useEffect(() => {
    return () => {
      if (voiceTimerRef.current !== null) {
        window.clearInterval(voiceTimerRef.current);
      }
      if (videoTimerRef.current !== null) {
        window.clearInterval(videoTimerRef.current);
      }
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      videoStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // Load a completed or in-progress job linked via ?jobId=<id>.
  useEffect(() => {
    if (!jobIdParam) {
      if (consumedJobIdRef.current) {
        consumedJobIdRef.current = null;
        setActiveJob(null);
        setHydratedJobId(null);
        setActiveTab("text");
        setTitle("");
        setSummary("");
        setBody("");
        setBodyTab("write");
        setRelatedSlugs([]);
        setRelatedSuggestions([]);
        setUploadedImages([]);
        setAudioUrl(null);
        setVideoUrl(null);
        setTranscript("");
        setTranscriptOpen(false);
        setFrames([]);
        setCuratorSuggestion(null);
        setCuratorError(null);
        setAssistResult(null);
        setAssistError(null);
        setPublishError(null);
        setRoomId(NO_SPACE);
        setCategoryId(NO_CATEGORY);
        spaceTouchedRef.current = false;
        categoryTouchedRef.current = false;
        setJobLoadError(null);
        setJobActionError(null);
      }
      return;
    }
    if (consumedJobIdRef.current === jobIdParam) return;
    consumedJobIdRef.current = jobIdParam;
    let cancelled = false;
    setJobLoadError(null);
    (async () => {
      try {
        const response = await fetch(
          `/api/posts/jobs/${encodeURIComponent(jobIdParam)}`,
          { cache: "no-store", headers: { Accept: "application/json" } },
        );
        const data = (await response.json().catch(() => null)) as
          | { job?: PostJob; message?: string }
          | null;
        if (cancelled) return;
        if (!response.ok || !data?.job) {
          throw new Error(data?.message || "Could not load that post job.");
        }
        const job = data.job;
        setActiveJob(job);
        setHydratedJobId(null);
        setActiveTab(job.mode === "video" ? "video" : "voice");
      } catch (caught) {
        if (!cancelled) {
          consumedJobIdRef.current = null;
          setJobLoadError(
            caught instanceof Error
              ? caught.message
              : "Could not load that post job.",
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jobIdParam]);

  // Poll the active job quickly while it is queued/processing.
  const activeJobId = activeJob?.id ?? null;
  const activeJobStatus = activeJob?.status ?? null;

  useEffect(() => {
    if (!activeJobId) return;
    if (activeJobStatus !== "queued" && activeJobStatus !== "processing") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch(
          `/api/posts/jobs/${encodeURIComponent(activeJobId)}`,
          { cache: "no-store", headers: { Accept: "application/json" } },
        );
        if (!response.ok) return;
        const data = (await response.json().catch(() => null)) as
          | { job?: PostJob }
          | null;
        if (!cancelled && data?.job) {
          setActiveJob((current) =>
            current && current.id === data.job!.id ? data.job! : current,
          );
        }
      } catch {
        // Keep polling; the job service may be briefly unreachable.
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobId, activeJobStatus]);

  // Hydrate the editable draft once a job becomes ready.
  useEffect(() => {
    if (!activeJob || activeJob.status !== "ready") return;
    if (hydratedJobId === activeJob.id) return;
    const result: PostJobResult = postJobResult(activeJob) ?? {};
    const related = result.related_posts ?? result.relatedPosts ?? [];
    const safeRelated = Array.isArray(related) ? related : [];
    const mediaUrl = postJobInputMediaUrl(activeJob);

    setTitle(result.title ?? "");
    setSummary(result.summary ?? "");
    setBody(result.markdown ?? result.content_markdown ?? "");
    setBodyTab("write");
    setRelatedSuggestions(safeRelated);
    setRelatedSlugs(
      safeRelated
        .map((post) => post.slug)
        .filter((slug): slug is string => typeof slug === "string" && slug.length > 0),
    );
    setUploadedImages([]);
    setAudioUrl(
      result.audio_url ??
        result.audioUrl ??
        (activeJob.mode === "voice" ? mediaUrl : null) ??
        null,
    );
    setVideoUrl(
      result.video_url ??
        result.videoUrl ??
        (activeJob.mode === "video" ? mediaUrl : null) ??
        null,
    );
    setTranscript(result.transcript ?? "");
    setTranscriptOpen(false);
    setFrames(
      Array.isArray(result.frames)
        ? result.frames
        : Array.isArray(result.screenshots)
          ? result.screenshots
          : [],
    );
    setAssistResult(null);
    setAssistError(null);
    setPublishError(null);
    setJobActionError(null);
    setCuratorSuggestion(null);
    setCuratorError(null);
    setRoomId(NO_SPACE);
    setCategoryId(NO_CATEGORY);
    spaceTouchedRef.current = false;
    categoryTouchedRef.current = false;
    setHydratedJobId(activeJob.id);
    void markSeen(activeJob.id);
  }, [activeJob, hydratedJobId, markSeen]);

  // Debounced local curator classification as the draft changes.
  useEffect(() => {
    if (!session?.canEdit) return;
    const trimmedTitle = title.trim();
    const trimmedSummary = summary.trim();
    const trimmedBody = body.trim();
    if (!trimmedTitle && !trimmedSummary && !trimmedBody) {
      setCuratorSuggestion(null);
      setCuratorLoading(false);
      return;
    }
    if (trimmedTitle.length + trimmedBody.length < 6) return;
    const timer = window.setTimeout(() => {
      void runCuratorClassify(trimmedTitle, trimmedSummary, trimmedBody);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [title, summary, body, session?.canEdit]);

  // -------------------------------------------------------------------------
  // Curator classification
  // -------------------------------------------------------------------------

  async function runCuratorClassify(
    trimmedTitle: string,
    trimmedSummary: string,
    trimmedBody: string,
  ) {
    const requestId = curatorRequestIdRef.current + 1;
    curatorRequestIdRef.current = requestId;
    setCuratorLoading(true);
    try {
      const response = await fetch("/api/curator/classify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          title: trimmedTitle || "Untitled post",
          summary: trimmedSummary,
          content: trimmedBody,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | (CuratorClassification & { message?: string })
        | null;
      if (!response.ok || !data) {
        throw new Error(data?.message || "Curator could not classify this post.");
      }
      if (requestId !== curatorRequestIdRef.current) return;
      setCuratorSuggestion(data);
      setCuratorError(null);
      if (!spaceTouchedRef.current && data.space?.id) {
        setRoomId(data.space.id);
      }
      if (!categoryTouchedRef.current && data.category?.id) {
        setCategoryId(data.category.id);
      }
    } catch (caught) {
      if (requestId === curatorRequestIdRef.current) {
        setCuratorError(
          caught instanceof Error ? caught.message : "Curator is unavailable.",
        );
      }
    } finally {
      if (requestId === curatorRequestIdRef.current) {
        setCuratorLoading(false);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Shared job tracking / retry / hydration reset
  // -------------------------------------------------------------------------

  function startTrackedJob(job: PostJob) {
    setActiveJob(job);
    setHydratedJobId(null);
    setTitle("");
    setSummary("");
    setBody("");
    setBodyTab("write");
    setRelatedSlugs([]);
    setRelatedSuggestions([]);
    setUploadedImages([]);
    setUploadError(null);
    setAudioUrl(null);
    setVideoUrl(null);
    setTranscript("");
    setTranscriptOpen(false);
    setFrames([]);
    setAssistResult(null);
    setAssistError(null);
    setPublishError(null);
    setJobActionError(null);
    setCuratorSuggestion(null);
    setCuratorError(null);
    setCuratorLoading(false);
    curatorRequestIdRef.current += 1;
    setRoomId(NO_SPACE);
    setCategoryId(NO_CATEGORY);
    spaceTouchedRef.current = false;
    categoryTouchedRef.current = false;
    trackJob(job);
    void requestNotificationPermission();
    setActiveTab(job.mode === "video" ? "video" : "voice");
  }

  async function retryActiveJob() {
    if (!activeJob || retrying) return;
    setRetrying(true);
    setJobActionError(null);
    try {
      const response = await fetch(
        `/api/posts/jobs/${encodeURIComponent(activeJob.id)}/retry`,
        { method: "POST", headers: { Accept: "application/json" } },
      );
      const data = (await response.json().catch(() => null)) as
        | { job?: PostJob; message?: string }
        | null;
      if (!response.ok || !data?.job) {
        throw new Error(data?.message || "Could not retry this job.");
      }
      setActiveJob(data.job);
      setHydratedJobId(null);
      trackJob(data.job);
      void requestNotificationPermission();
    } catch (caught) {
      setJobActionError(
        caught instanceof Error ? caught.message : "Could not retry this job.",
      );
    } finally {
      setRetrying(false);
    }
  }

  // -------------------------------------------------------------------------
  // Voice capture
  // -------------------------------------------------------------------------

  async function startVoiceRecording() {
    if (voiceStatus === "recording" || voiceStatus === "paused") return;
    setVoiceError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError(
        "Microphone recording is not supported in this browser. Upload an audio file instead.",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      voiceChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          voiceChunksRef.current.push(event.data);
        }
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
        if (voiceTimerRef.current !== null) {
          window.clearInterval(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
        voiceStreamRef.current = null;
        voiceRecorderRef.current = null;
        voicePausedRef.current = false;
        setVoiceFile(file);
        setVoicePreviewUrl(URL.createObjectURL(blob));
        setVoiceStatus("ready");
      };
      voiceRecorderRef.current = recorder;
      recorder.start();
      setVoiceElapsed(0);
      voicePausedRef.current = false;
      setVoiceStatus("recording");
      if (voiceTimerRef.current !== null) {
        window.clearInterval(voiceTimerRef.current);
      }
      voiceTimerRef.current = window.setInterval(() => {
        if (voicePausedRef.current) return;
        setVoiceElapsed((previous) => Math.round((previous + 0.25) * 100) / 100);
      }, 250);
    } catch (caught) {
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
      setVoiceError(
        caught instanceof Error && caught.name === "NotAllowedError"
          ? "Microphone permission was denied."
          : "Could not start microphone recording.",
      );
    }
  }

  function pauseVoiceRecording() {
    const recorder = voiceRecorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.pause();
      voicePausedRef.current = true;
      setVoiceStatus("paused");
    }
  }

  function resumeVoiceRecording() {
    const recorder = voiceRecorderRef.current;
    if (recorder && recorder.state === "paused") {
      recorder.resume();
      voicePausedRef.current = false;
      setVoiceStatus("recording");
    }
  }

  function stopVoiceRecording() {
    const recorder = voiceRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function handleVoiceUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setVoiceFile(file);
    setVoicePreviewUrl(URL.createObjectURL(file));
    setVoiceElapsed(0);
    setVoiceStatus("ready");
    setVoiceError(null);
    event.target.value = "";
  }

  function resetVoiceCapture() {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    const recorder = voiceRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore recorder shutdown errors.
        }
      }
    }
    voiceRecorderRef.current = null;
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    voiceStreamRef.current = null;
    voicePausedRef.current = false;
    setVoiceFile(null);
    setVoicePreviewUrl(null);
    setVoiceElapsed(0);
    setVoiceStatus("idle");
    setVoiceError(null);
    setJobActionError(null);
    if (activeJob?.mode === "voice") {
      setActiveJob(null);
      setHydratedJobId(null);
    }
    setJobLoadError(null);
  }

  async function submitVoiceJob() {
    if (!voiceFile || voiceSubmitting) return;
    setVoiceSubmitting(true);
    setVoiceError(null);
    void requestNotificationPermission();
    try {
      const form = new FormData();
      form.append("audio", voiceFile, voiceFile.name);
      const existingRoomId = rooms.some((room) => room.id === roomId)
        ? roomId
        : null;
      if (existingRoomId) form.append("roomId", existingRoomId);
      const response = await fetch("/api/posts/from-voice", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: form,
      });
      const data = (await response.json().catch(() => null)) as
        | { jobId?: string; job?: PostJob; message?: string }
        | null;
      if (!response.ok || !data?.job) {
        throw new Error(data?.message || "Could not start the voice post job.");
      }
      startTrackedJob(data.job);
    } catch (caught) {
      setVoiceError(
        caught instanceof Error
          ? caught.message
          : "Could not start the voice post job.",
      );
    } finally {
      setVoiceSubmitting(false);
    }
  }

  // -------------------------------------------------------------------------
  // Video capture
  // -------------------------------------------------------------------------

  async function startVideoRecording() {
    if (videoStatus === "recording") return;
    setVideoError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVideoError(
        "Camera recording is not supported in this browser. Upload a video file instead.",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices
        .getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: true,
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === "NotAllowedError") {
            throw error;
          }
          return navigator.mediaDevices.getUserMedia({ video: true });
        });
      videoStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      videoChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          videoChunksRef.current.push(event.data);
        }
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
        if (videoTimerRef.current !== null) {
          window.clearInterval(videoTimerRef.current);
          videoTimerRef.current = null;
        }
        videoStreamRef.current?.getTracks().forEach((track) => track.stop());
        videoStreamRef.current = null;
        videoRecorderRef.current = null;
        if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
        setVideoFile(file);
        setVideoPreviewUrl(URL.createObjectURL(blob));
        setVideoStatus("ready");
      };
      videoRecorderRef.current = recorder;
      recorder.start();
      setVideoElapsed(0);
      setVideoStatus("recording");
      if (videoTimerRef.current !== null) {
        window.clearInterval(videoTimerRef.current);
      }
      videoTimerRef.current = window.setInterval(() => {
        setVideoElapsed((previous) => Math.round((previous + 0.25) * 100) / 100);
      }, 250);
    } catch (caught) {
      videoStreamRef.current?.getTracks().forEach((track) => track.stop());
      videoStreamRef.current = null;
      setVideoError(
        caught instanceof Error && caught.name === "NotAllowedError"
          ? "Camera or microphone permission was denied."
          : "Could not start camera recording.",
      );
    }
  }

  function stopVideoRecording() {
    if (videoTimerRef.current !== null) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    const recorder = videoRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function handleVideoUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setVideoElapsed(0);
    setVideoStatus("ready");
    setVideoError(null);
    event.target.value = "";
  }

  function resetVideoCapture() {
    if (videoTimerRef.current !== null) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    const recorder = videoRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore recorder shutdown errors.
        }
      }
    }
    videoRecorderRef.current = null;
    videoStreamRef.current?.getTracks().forEach((track) => track.stop());
    videoStreamRef.current = null;
    if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoElapsed(0);
    setVideoStatus("idle");
    setVideoError(null);
    setJobActionError(null);
    if (activeJob?.mode === "video") {
      setActiveJob(null);
      setHydratedJobId(null);
    }
    setJobLoadError(null);
  }

  async function submitVideoJob() {
    if (!videoFile || videoSubmitting) return;
    setVideoSubmitting(true);
    setVideoError(null);
    void requestNotificationPermission();
    try {
      const form = new FormData();
      form.append("video", videoFile, videoFile.name);
      const existingRoomId = rooms.some((room) => room.id === roomId)
        ? roomId
        : null;
      if (existingRoomId) form.append("roomId", existingRoomId);
      const response = await fetch("/api/posts/from-video", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: form,
      });
      const data = (await response.json().catch(() => null)) as
        | { jobId?: string; job?: PostJob; message?: string }
        | null;
      if (!response.ok || !data?.job) {
        throw new Error(data?.message || "Could not start the video post job.");
      }
      startTrackedJob(data.job);
    } catch (caught) {
      setVideoError(
        caught instanceof Error
          ? caught.message
          : "Could not start the video post job.",
      );
    } finally {
      setVideoSubmitting(false);
    }
  }

  // -------------------------------------------------------------------------
  // Draft editing helpers
  // -------------------------------------------------------------------------

  async function handleAttachment(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/uploads", {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => null)) as
        | (UploadResponse & { message?: string })
        | null;
      if (!response.ok || !data?.url) {
        throw new Error(data?.message || "Upload failed.");
      }
      const mimeType = data.mimeType || file.type || "";
      const isImage =
        mimeType.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(data.filename ?? "");
      const label =
        file.name.replace(/[[\]()]/g, "").trim() || data.filename || "Attachment";
      const snippet = isImage
        ? `![${label}](${data.url})`
        : `[${label}](${data.url})`;
      setBody((previous) => {
        const trimmed = previous.replace(/\s+$/, "");
        return `${trimmed}${trimmed ? "\n\n" : ""}${snippet}\n`;
      });
      if (isImage) {
        setUploadedImages((previous) => [
          ...previous,
          {
            url: data.url,
            filename: data.filename || label,
            mimeType,
            name: label,
          },
        ]);
      }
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

  function insertRelatedLink(post: RelatedPostItem) {
    const slug = post.slug || post.url?.replace(/^\/wiki\//, "") || "";
    const url = post.url || `/wiki/${slug}`;
    const label = (post.title || slug || "Related post").replace(/[[\]]/g, "");
    const link = `[${label}](${url})`;
    setBody((previous) => {
      if (previous.includes(`](${url})`)) return previous;
      const trimmed = previous.replace(/\s+$/, "");
      return `${trimmed}${trimmed ? "\n\n" : ""}${link}\n`;
    });
    if (slug) {
      setRelatedSlugs((previous) =>
        previous.includes(slug) ? previous : [...previous, slug],
      );
    }
    setBodyTab("write");
    toast("Link inserted", { description: post.title || slug });
  }

  async function runAssist() {
    if (assistLoading) return;
    const content = body.trim() || summary.trim() || title.trim();
    if (!content) {
      setAssistError("Add a title, summary, or some content first.");
      return;
    }
    setAssistLoading(true);
    setAssistError(null);
    try {
      const response = await fetch("/api/posts/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          content: body.trim() || content,
          title: title.trim() || undefined,
          roomId: rooms.some((room) => room.id === roomId) ? roomId : null,
          mediaNames: uploadedImages.map((image) => image.name),
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | (AssistResponse & { message?: string })
        | null;
      if (!response.ok || !data) {
        throw new Error(data?.message || "Could not prepare suggestions.");
      }
      const related = Array.isArray(data.related_posts)
        ? data.related_posts
        : [];
      setAssistResult({
        title: data.title ?? "",
        summary: data.summary ?? "",
        related_posts: related,
      });
      setRelatedSuggestions(related);
    } catch (caught) {
      setAssistError(
        caught instanceof Error
          ? caught.message
          : "Could not prepare suggestions.",
      );
    } finally {
      setAssistLoading(false);
    }
  }

  function applyAssist() {
    if (!assistResult) return;
    if (assistResult.title.trim()) setTitle(assistResult.title.trim());
    if (assistResult.summary.trim()) setSummary(assistResult.summary.trim());
    toast("Title & summary applied", { variant: "success" });
  }

  async function handlePublish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setPublishError(null);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setPublishError("A title is required.");
      return;
    }
    setSaving(true);
    const existingRoomId = rooms.some((room) => room.id === roomId)
      ? roomId
      : null;
    const categorySlug = selectedCategoryOption?.slug?.trim() || "general";
    const existingCategory = categories.find((category) => category.id === categoryId);
    const payload = {
      title: trimmedTitle,
      summary: summary.trim(),
      category: categorySlug,
      categoryId: existingCategory?.id ?? null,
      roomId: existingRoomId,
      requiredRole: "viewer",
      stewardContact: "",
      rules: [],
      markdownBody: body,
      status: "published",
      entryType: parentSlug ? "thread" : "post",
      parentSlug: parentSlug ?? null,
      relatedSlugs,
      videoUrl: videoUrl ?? null,
      audioUrl: audioUrl ?? null,
      videoHighlights: [],
      media: uploadedImages.map((image) => ({
        url: image.url,
        type: image.mimeType,
        alt: image.name,
      })),
    };

    try {
      const response = await fetch("/api/wiki", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as
        | { page?: { slug?: string }; message?: string }
        | null;
      if (!response.ok) {
        setPublishError(data?.message || "Could not publish the post.");
        setSaving(false);
        return;
      }
      const createdSlug = data?.page?.slug;
      if (createdSlug) {
        void fetch("/api/curator/classify", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            title: trimmedTitle,
            summary: summary.trim(),
            content: body,
            postSlug: createdSlug,
            apply: true,
          }),
        }).catch(() => undefined);
      }
      toast("Published", { description: trimmedTitle, variant: "success" });
      router.push(createdSlug ? `/wiki/${createdSlug}` : "/");
      router.refresh();
    } catch {
      setPublishError("Could not reach the server.");
      setSaving(false);
    }
  }

  // -------------------------------------------------------------------------
  // Derived options / labels
  // -------------------------------------------------------------------------

  const selectedCategoryOption = useMemo(() => {
    if (categoryId === NO_CATEGORY) return null;
    const existing = categories.find((category) => category.id === categoryId);
    if (existing) return existing;
    if (curatorSuggestion && curatorSuggestion.category.id === categoryId) {
      return curatorSuggestion.category;
    }
    return null;
  }, [categoryId, categories, curatorSuggestion]);

  const spaceOptions = useMemo(() => {
    const list: Array<{
      id: string;
      name: string;
      zoneType: string;
      isNew: boolean;
    }> = rooms.map((room) => ({
      id: room.id,
      name: room.name,
      zoneType: room.zoneType,
      isNew: false,
    }));
    if (
      curatorSuggestion?.space?.id &&
      !list.some((option) => option.id === curatorSuggestion.space.id)
    ) {
      list.push({
        id: curatorSuggestion.space.id,
        name: curatorSuggestion.space.name,
        zoneType: curatorSuggestion.space.zoneType ?? "indoor",
        isNew: true,
      });
    }
    if (roomId !== NO_SPACE && !list.some((option) => option.id === roomId)) {
      list.push({
        id: roomId,
        name:
          curatorSuggestion?.space.id === roomId
            ? curatorSuggestion.space.name
            : "Selected space",
        zoneType: "indoor",
        isNew: true,
      });
    }
    return list;
  }, [rooms, curatorSuggestion, roomId]);

  const categoryOptions = useMemo(() => {
    const list: Array<{
      id: string;
      name: string;
      slug: string;
      isNew: boolean;
    }> = categories.map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      isNew: false,
    }));
    if (
      curatorSuggestion?.category?.id &&
      !list.some((option) => option.id === curatorSuggestion.category.id)
    ) {
      list.push({
        id: curatorSuggestion.category.id,
        name: curatorSuggestion.category.name,
        slug: curatorSuggestion.category.slug,
        isNew: true,
      });
    }
    if (
      categoryId !== NO_CATEGORY &&
      !list.some((option) => option.id === categoryId)
    ) {
      list.push({
        id: categoryId,
        name:
          curatorSuggestion?.category.id === categoryId
            ? curatorSuggestion.category.name
            : "Selected category",
        slug:
          curatorSuggestion?.category.id === categoryId
            ? curatorSuggestion.category.slug
            : fallbackSlug(categoryId),
        isNew: true,
      });
    }
    return list;
  }, [categories, curatorSuggestion, categoryId]);

  const parentTitle = useMemo(() => {
    if (!parentSlug) return null;
    return (
      pages.find((candidate) => candidate.slug === parentSlug)?.title ??
      parentSlug
    );
  }, [pages, parentSlug]);

  const selectedSpaceLabel =
    spaceOptions.find((option) => option.id === roomId)?.name ?? "No space";
  const selectedCategoryLabel =
    categoryOptions.find((option) => option.id === categoryId)?.name ??
    "No category";

  // -------------------------------------------------------------------------
  // Auth gates (after all hooks)
  // -------------------------------------------------------------------------

  if (sessionLoading && !session) {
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

  // -------------------------------------------------------------------------
  // Reusable draft pieces
  // -------------------------------------------------------------------------

  function renderRelatedCards(posts: RelatedPostItem[]) {
    return (
      <ul className="space-y-2">
        {posts.map((post) => {
          const slug = post.slug || post.url?.replace(/^\/wiki\//, "") || "";
          const url = post.url || `/wiki/${slug}`;
          const linked = Boolean(slug) && relatedSlugs.includes(slug);
          const percent =
            typeof post.score === "number"
              ? Math.round(Math.max(0, Math.min(1, post.score)) * 100)
              : null;
          return (
            <li
              key={`${slug}-${post.title}`}
              className="rounded-xl border border-border bg-background p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <Link
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 truncate text-sm font-medium text-heading no-underline transition-colors hover:text-primary"
                >
                  {post.title || slug}
                </Link>
                {percent !== null ? (
                  <span className="shrink-0 rounded-full border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums">
                    {percent}%
                  </span>
                ) : null}
              </div>
              {post.snippet ? (
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {post.snippet}
                </p>
              ) : null}
              <div className="mt-2 flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => insertRelatedLink(post)}
                >
                  <Link2 className="size-3.5" aria-hidden="true" />
                  Insert link
                </Button>
                {linked ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Check className="size-3" aria-hidden="true" />
                    Related
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  const placementCard = (
    <section
      aria-label="Space and category"
      className="rounded-2xl border border-border bg-card p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-serif-display text-lg">
          <MapPin className="size-4 text-primary" aria-hidden="true" />
          Space &amp; Category
        </h2>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
          {curatorLoading ? (
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="size-3" aria-hidden="true" />
          )}
          Local AI Curator
          {curatorSuggestion?.modelUsed ? (
            <span className="font-mono text-[10px] font-normal text-muted-foreground">
              {curatorSuggestion.modelUsed}
            </span>
          ) : null}
        </span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="smart-space"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Space
          </label>
          <Select
            value={roomId}
            onValueChange={(value) => {
              spaceTouchedRef.current = true;
              setRoomId(value);
            }}
          >
            <SelectTrigger id="smart-space" className="w-full bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_SPACE}>No specific space</SelectItem>
              {spaceOptions.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                  {option.isNew ? " (new space)" : ""}
                  {option.zoneType === "outdoor" ? " · outdoor" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="smart-category"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Category
          </label>
          <Select
            value={categoryId}
            onValueChange={(value) => {
              categoryTouchedRef.current = true;
              setCategoryId(value);
            }}
          >
            <SelectTrigger id="smart-category" className="w-full bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CATEGORY}>No category yet</SelectItem>
              {categoryOptions.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                  {option.isNew ? " (new category)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-background/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        <Sparkles
          className="mt-0.5 size-3.5 shrink-0 text-primary"
          aria-hidden="true"
        />
        {curatorLoading && !curatorSuggestion ? (
          <p>Reading your draft to suggest the best space and category…</p>
        ) : curatorSuggestion ? (
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="truncate font-medium text-heading">
              Suggested: {curatorSuggestion.space.name}
              {curatorSuggestion.spaceAction === "create" ? " (new space)" : ""}{" "}
              · {curatorSuggestion.category.name}
              {curatorSuggestion.categoryAction === "create"
                ? " (new category)"
                : ""}
            </p>
            {curatorSuggestion.reasoning ? (
              <p className="line-clamp-1 text-[11px] text-muted-foreground">
                {curatorSuggestion.reasoning}
              </p>
            ) : null}
          </div>
        ) : (
          <p>
            {curatorError
              ? "Curator is unavailable right now — choose a space and category manually."
              : "Start writing a title or body and the local curator will suggest a space and category."}
          </p>
        )}
      </div>
    </section>
  );

  const draftEditorCard = (
    <section
      aria-label="Post draft"
      className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"
    >
      <div className="space-y-2">
        <label
          htmlFor="smart-post-title"
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          Title
        </label>
        <Input
          id="smart-post-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Post title"
          className="editor-title-input h-12 border-border bg-background px-3.5 text-xl sm:text-2xl"
        />
      </div>

      <div className="space-y-2">
        <label
          htmlFor="smart-post-summary"
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          Summary
        </label>
        <Textarea
          id="smart-post-summary"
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
            htmlFor="smart-post-body"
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
              onChange={(event) => void handleAttachment(event)}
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
              {uploading ? "Uploading…" : "Attach image / file"}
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
              id="smart-post-body"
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
                <Markdown source={body} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing to preview yet.
                </p>
              )}
            </div>
          </TabsContent>
        </Tabs>

        {uploadedImages.length > 0 ? (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Attached images
            </p>
            <div className="flex flex-wrap gap-2">
              {uploadedImages.map((image) => (
                <a
                  key={image.url}
                  href={image.url}
                  target="_blank"
                  rel="noreferrer"
                  title={image.name}
                  className="block size-20 overflow-hidden rounded-lg border border-border bg-background transition-colors hover:border-primary/40"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={image.url}
                    alt={image.name}
                    className="size-full object-cover"
                  />
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );

  const smartAssistCard = (
    <Card className="gap-3 rounded-2xl border border-border bg-card py-4 shadow-sm">
      <CardHeader className="gap-1 px-4">
        <CardTitle className="flex items-center gap-2 font-serif-display text-base">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          Smart Assist
        </CardTitle>
        <CardDescription className="text-xs">
          Suggest a title, summary, and related posts from your draft.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 px-4">
        <Button
          type="button"
          size="sm"
          className="w-full"
          onClick={() => void runAssist()}
          disabled={assistLoading}
        >
          {assistLoading ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles aria-hidden="true" />
          )}
          {assistLoading
            ? "Drafting suggestions…"
            : "Suggest title, summary & related posts"}
        </Button>

        {assistError ? (
          <p className="text-xs text-destructive" role="alert">
            {assistError}
          </p>
        ) : null}

        {assistResult ? (
          <div className="space-y-3 rounded-xl border border-border bg-background p-3">
            <div>
              <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Suggested title
              </p>
              <p className="mt-0.5 text-sm font-medium text-heading">
                {assistResult.title}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Suggested summary
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {assistResult.summary || "No summary suggested."}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={applyAssist}
            >
              <Check className="size-3.5" aria-hidden="true" />
              Apply Title &amp; Summary
            </Button>
          </div>
        ) : null}

        {relatedSuggestions.length > 0 ? (
          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Related posts
            </p>
            {renderRelatedCards(relatedSuggestions)}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );

  const relatedCard =
    relatedSuggestions.length > 0 ? (
      <Card className="gap-3 rounded-2xl border border-border bg-card py-4 shadow-sm">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="flex items-center gap-2 font-serif-display text-base">
            <Link2 className="size-4 text-primary" aria-hidden="true" />
            Related Posts
          </CardTitle>
          <CardDescription className="text-xs">
            Matches from the wiki. Insert a link into your draft.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-4">
          {renderRelatedCards(relatedSuggestions)}
        </CardContent>
      </Card>
    ) : null;

  const publishCard = (
    <Card className="gap-3 rounded-2xl border border-border bg-card py-4 shadow-sm">
      <CardHeader className="gap-1 px-4">
        <CardTitle className="font-serif-display text-base">
          {parentSlug ? "Publish Sub-post" : "Publish"}
        </CardTitle>
        <CardDescription className="text-xs">
          Review your draft, then publish it to the wiki.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 px-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
            <Sparkles className="size-2.5" aria-hidden="true" />
            Local AI Curator
          </span>
          <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
            {selectedSpaceLabel}
          </span>
          <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
            {selectedCategoryLabel}
          </span>
        </div>

        {publishError ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {publishError}
          </div>
        ) : null}

        <Button type="submit" size="lg" className="w-full" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {saving
            ? "Publishing…"
            : parentSlug
              ? "Publish Sub-post"
              : "Publish Post"}
        </Button>
        <Button asChild variant="ghost" size="sm" className="w-full">
          <Link
            href={parentSlug ? `/wiki/${parentSlug}` : "/"}
            className="no-underline"
          >
            Cancel
          </Link>
        </Button>
      </CardContent>
    </Card>
  );

  function renderDraftLayout(options: {
    top?: ReactNode;
    bottom?: ReactNode;
    right?: ReactNode;
  }) {
    return (
      <form onSubmit={(event) => void handlePublish(event)}>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-5">
            {options.top}
            {placementCard}
            {draftEditorCard}
            {options.bottom}
          </div>
          <aside className="space-y-5 lg:sticky lg:top-20 lg:self-start">
            {options.right}
            {publishCard}
          </aside>
        </div>
      </form>
    );
  }

  // -------------------------------------------------------------------------
  // Voice / video stage views
  // -------------------------------------------------------------------------

  function renderVoiceCapture() {
    const recording = voiceStatus === "recording";
    const paused = voiceStatus === "paused";
    const ready = voiceStatus === "ready";
    return (
      <section
        aria-label="Voice recorder"
        className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sage/15 text-primary">
            <Mic className="size-4.5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-serif-display text-lg">Voice-to-text composer</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              Record a voice memo or upload an audio file. It will be transcribed
              and transformed into an editable wiki draft in the background.
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col items-center rounded-2xl border border-border bg-background px-4 py-7 text-center">
          <div className="relative inline-flex items-center justify-center">
            {recording ? (
              <span
                className="absolute inline-flex size-24 animate-ping rounded-full bg-destructive/20"
                aria-hidden="true"
              />
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (ready) {
                  resetVoiceCapture();
                } else if (paused) {
                  resumeVoiceRecording();
                } else if (!recording) {
                  void startVoiceRecording();
                }
              }}
              disabled={recording}
              aria-label={
                ready
                  ? "Record a new voice note"
                  : recording
                    ? "Recording in progress"
                    : paused
                      ? "Resume recording"
                      : "Start recording"
              }
              className={cn(
                "relative z-10 flex size-20 items-center justify-center rounded-full text-primary-foreground shadow-lg transition-transform outline-none focus-visible:ring-4 focus-visible:ring-ring/40 active:scale-95 disabled:cursor-default",
                recording
                  ? "bg-destructive"
                  : paused
                    ? "bg-terracotta"
                    : "bg-primary hover:scale-105",
              )}
            >
              {recording ? (
                <Square className="size-7 fill-current" aria-hidden="true" />
              ) : (
                <Mic className="size-8" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="mt-4 flex items-center gap-2 text-sm font-medium text-heading tabular-nums">
            <span
              className={cn(
                "size-2 rounded-full",
                recording
                  ? "animate-pulse bg-destructive"
                  : paused
                    ? "bg-glow"
                    : ready
                      ? "bg-primary"
                      : "bg-muted-foreground/50",
              )}
              aria-hidden="true"
            />
            {recording
              ? "Recording"
              : paused
                ? "Paused"
                : ready
                  ? "Recording ready"
                  : "Ready to record"}{" "}
            · {formatTimestamp(Math.floor(voiceElapsed))}
          </div>

          <div className="mt-3">
            <VoiceWaveform active={recording} />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {recording || paused ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={paused ? resumeVoiceRecording : pauseVoiceRecording}
                >
                  {paused ? (
                    <Play className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Pause className="size-3.5" aria-hidden="true" />
                  )}
                  {paused ? "Resume" : "Pause"}
                </Button>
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
            ) : null}

            {ready && voiceFile ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetVoiceCapture}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  Retake
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void submitVoiceJob()}
                  disabled={voiceSubmitting}
                >
                  {voiceSubmitting ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="size-3.5" aria-hidden="true" />
                  )}
                  {voiceSubmitting ? "Starting…" : "Create post draft"}
                </Button>
              </>
            ) : null}

            {!recording && !paused ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => voiceFileInputRef.current?.click()}
                disabled={voiceSubmitting}
              >
                <Upload className="size-3.5" aria-hidden="true" />
                Upload audio file
              </Button>
            ) : null}
          </div>

          <input
            ref={voiceFileInputRef}
            type="file"
            accept="audio/*,.webm,.mp3,.m4a,.wav,.ogg"
            className="hidden"
            onChange={handleVoiceUpload}
          />

          {ready && voiceFile ? (
            <p className="mt-3 max-w-full truncate text-xs text-muted-foreground">
              {voiceFile.name}
            </p>
          ) : null}

          {ready && voicePreviewUrl ? (
            <audio
              controls
              src={voicePreviewUrl}
              className="mt-3 w-full max-w-md"
            />
          ) : null}

          {voiceError ? (
            <p className="mt-3 text-xs text-destructive" role="alert">
              {voiceError}
            </p>
          ) : null}

          {!ready && !recording && !paused ? (
            <p className="mt-3 text-xs text-muted-foreground">
              Record a voice memo or upload .webm, .mp3, .m4a, .wav, or .ogg.
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  function renderVideoCapture() {
    const recording = videoStatus === "recording";
    const ready = videoStatus === "ready";
    return (
      <section
        aria-label="Video recorder"
        className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-glow/20 text-terracotta">
            <Video className="size-4.5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-serif-display text-lg">Walk-and-talk video</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              Record from your camera or upload a clip. The draft will include
              annotated screenshots, timestamps, and captions.
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          {recording ? (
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
                REC {formatTimestamp(Math.floor(videoElapsed))}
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
          ) : ready && videoPreviewUrl ? (
            <video
              controls
              playsInline
              src={videoPreviewUrl}
              className="aspect-video w-full rounded-xl border border-border bg-black object-contain"
            />
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-background px-4 py-10 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-glow/20 text-terracotta">
                <Video className="size-5" aria-hidden="true" />
              </span>
              <p className="mt-3 font-serif-display text-lg">
                Record or upload a walk-and-talk
              </p>
              <p className="mt-1 max-w-md text-sm leading-relaxed text-muted-foreground">
                Key moments are captured as annotated screenshots with highlighted
                objects, timestamps, and captions.
              </p>
            </div>
          )}

          {!recording ? (
            <div className="flex flex-wrap items-center gap-2">
              {ready ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={resetVideoCapture}
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    Retake
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void submitVideoJob()}
                    disabled={videoSubmitting}
                  >
                    {videoSubmitting ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="size-3.5" aria-hidden="true" />
                    )}
                    {videoSubmitting ? "Starting…" : "Create post draft"}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void startVideoRecording()}
                  >
                    <Video className="size-3.5" aria-hidden="true" />
                    Record from camera
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => videoFileInputRef.current?.click()}
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    Upload video file
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => videoCaptureInputRef.current?.click()}
                  >
                    <Camera className="size-3.5" aria-hidden="true" />
                    Use phone camera
                  </Button>
                </>
              )}
            </div>
          ) : null}

          <input
            ref={videoFileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
            className="hidden"
            onChange={handleVideoUpload}
          />
          <input
            ref={videoCaptureInputRef}
            type="file"
            accept="video/*"
            capture="environment"
            className="hidden"
            onChange={handleVideoUpload}
          />

          {videoFile && ready ? (
            <p className="truncate text-xs text-muted-foreground">
              {videoFile.name}
            </p>
          ) : null}

          {videoError ? (
            <p className="text-xs text-destructive" role="alert">
              {videoError}
            </p>
          ) : null}

          {!ready && !recording ? (
            <p className="text-xs text-muted-foreground">
              Record a walk-and-talk or upload .mp4, .webm, or .mov.
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  function renderProcessing(job: PostJob) {
    const isVideo = job.mode === "video";
    const progress = Math.max(0, Math.min(100, job.progress ?? 0));
    const barWidth =
      job.status === "ready"
        ? 100
        : Math.max(progress, job.status === "queued" ? 4 : 6);
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="gap-4 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-xl",
                isVideo
                  ? "bg-glow/20 text-terracotta"
                  : "bg-sage/15 text-primary",
              )}
            >
              {isVideo ? (
                <Video className="size-5" aria-hidden="true" />
              ) : (
                <Mic className="size-5" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="font-serif-display text-xl">
                {job.status === "ready"
                  ? "Preparing your draft"
                  : isVideo
                    ? "Building your video post draft"
                    : "Turning your voice note into a draft"}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {isVideo
                  ? "Extracting keyframes, annotating screenshots, and writing the post."
                  : "Transcribing your recording and writing the post."}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-heading">
                <Loader2
                  className="size-3.5 animate-spin text-primary"
                  aria-hidden="true"
                />
                {job.status === "ready"
                  ? "Preparing draft"
                  : postJobStageLabel(job.stage)}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {job.status === "ready" ? 100 : progress}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <motion.div
                className={cn(
                  "h-full rounded-full",
                  isVideo ? "bg-terracotta" : "bg-primary",
                )}
                initial={false}
                animate={{ width: `${barWidth}%` }}
                transition={{ duration: 0.45, ease: "easeOut" }}
              />
            </div>
          </div>

          <div
            className="flex items-start gap-2 rounded-xl border border-border bg-background px-3.5 py-3 text-xs leading-relaxed text-muted-foreground"
            role="status"
          >
            <Info
              className="mt-0.5 size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <p>
              Processing continues in the background — you can navigate away or
              close this tab and we&apos;ll notify you when ready.
            </p>
          </div>
        </Card>
      </div>
    );
  }

  function renderFailedJob(job: PostJob) {
    const isVideo = job.mode === "video";
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="gap-4 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <AlertCircle className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif-display text-xl">
                {isVideo
                  ? "Could not finish your video post"
                  : "Could not finish your voice post"}
              </h2>
              <p
                className="mt-1 text-sm leading-relaxed text-destructive"
                role="alert"
              >
                {postJobError(job) || "Processing failed."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => void retryActiveJob()}
              disabled={retrying}
            >
              {retrying ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="size-3.5" aria-hidden="true" />
              )}
              {retrying ? "Retrying…" : "Retry"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={isVideo ? resetVideoCapture : resetVoiceCapture}
            >
              Start over
            </Button>
          </div>
          {jobActionError ? (
            <p className="text-xs text-destructive" role="alert">
              {jobActionError}
            </p>
          ) : null}
        </Card>
      </div>
    );
  }

  function renderVoiceReadyHeader() {
    const audioSource =
      audioUrl ?? (activeJob ? postJobInputMediaUrl(activeJob) : null);
    return (
      <section
        aria-label="Voice note draft"
        className="rounded-2xl border border-border bg-card p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sage/15 text-primary">
              <Mic className="size-4.5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-serif-display text-lg">
                Voice note transformed into a draft
              </h2>
              <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                Edit the written post below, attach extra pictures, and publish
                when it reads the way you want.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={resetVoiceCapture}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            New voice note
          </Button>
        </div>

        {audioSource ? (
          <audio controls src={audioSource} className="mt-4 w-full" />
        ) : null}

        {transcript ? (
          <div className="mt-4 rounded-xl border border-border bg-background">
            <button
              type="button"
              onClick={() => setTranscriptOpen((open) => !open)}
              aria-expanded={transcriptOpen}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm font-medium text-heading"
            >
              <span className="inline-flex items-center gap-2">
                <FileText
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                Transcript
              </span>
              <ChevronDown
                className={cn(
                  "size-4 text-muted-foreground transition-transform",
                  transcriptOpen && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>
            <AnimatePresence initial={false}>
              {transcriptOpen ? (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <p className="border-t border-border px-3.5 py-3 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {transcript}
                  </p>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        ) : null}
      </section>
    );
  }

  function renderVideoGallery(items: VideoFrameItem[]) {
    if (items.length === 0) return null;
    return (
      <section
        aria-label="Annotated screenshots"
        className="rounded-2xl border border-border bg-card p-5 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-glow/20 text-terracotta">
            <Images className="size-4.5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-serif-display text-lg">Annotated Screenshots</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              Key moments with highlighted objects, timestamps, and captions.
              They are already included in the draft below.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {items.map((item) => {
            const timeSec = item.timeSec ?? item.time_sec ?? 0;
            const imageUrl = item.imageUrl ?? item.image_url ?? item.url ?? "";
            const timestamp = formatTimestamp(Math.floor(timeSec));
            return (
              <figure
                key={`${item.index}-${timeSec}`}
                className="overflow-hidden rounded-xl border border-border bg-background"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-black">
                  {imageUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={imageUrl}
                      alt={`${item.label} at ${timestamp}`}
                      loading="lazy"
                      className="size-full object-cover"
                    />
                  ) : null}
                  <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-sm">
                    <Clock className="size-3" aria-hidden="true" />
                    {timestamp}
                  </span>
                  <span className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-full border border-border bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-heading backdrop-blur-sm">
                    {item.label}
                  </span>
                </div>
                <figcaption className="p-3 text-xs leading-relaxed text-muted-foreground">
                  {item.caption}
                </figcaption>
              </figure>
            );
          })}
        </div>
      </section>
    );
  }

  function renderVideoReference() {
    const source =
      videoUrl ?? (activeJob ? postJobInputMediaUrl(activeJob) : null);
    if (!source) return null;
    return (
      <section
        aria-label="Original video reference"
        className="rounded-2xl border border-border bg-card p-5 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-glow/20 text-terracotta">
            <Video className="size-4.5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-serif-display text-lg">Original Video Reference</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              Reference clip for the annotated screenshots above.
            </p>
          </div>
        </div>
        <video
          controls
          playsInline
          preload="metadata"
          src={source}
          className="mt-4 aspect-video w-full rounded-xl border border-border bg-black object-contain"
        />
      </section>
    );
  }

  // -------------------------------------------------------------------------
  // Tab content selection
  // -------------------------------------------------------------------------

  const jobForTab =
    activeJob && activeJob.mode === activeTab ? activeJob : null;

  let stageKey: string = activeTab;
  let tabContent: ReactNode;

  if (activeTab === "text") {
    stageKey = "text";
    tabContent = renderDraftLayout({ right: smartAssistCard });
  } else if (activeTab === "voice") {
    if (jobForTab) {
      if (jobForTab.status === "failed") {
        stageKey = "voice-failed";
        tabContent = renderFailedJob(jobForTab);
      } else if (jobForTab.status === "ready") {
        if (hydratedJobId === jobForTab.id) {
          stageKey = "voice-ready";
          tabContent = renderDraftLayout({
            top: renderVoiceReadyHeader(),
            right: relatedCard,
          });
        } else {
          stageKey = "voice-processing";
          tabContent = renderProcessing(jobForTab);
        }
      } else {
        stageKey = "voice-processing";
        tabContent = renderProcessing(jobForTab);
      }
    } else {
      stageKey = "voice-capture";
      tabContent = renderVoiceCapture();
    }
  } else {
    if (jobForTab) {
      if (jobForTab.status === "failed") {
        stageKey = "video-failed";
        tabContent = renderFailedJob(jobForTab);
      } else if (jobForTab.status === "ready") {
        if (hydratedJobId === jobForTab.id) {
          stageKey = "video-ready";
          tabContent = renderDraftLayout({
            top: renderVideoGallery(frames),
            bottom: renderVideoReference(),
            right: relatedCard,
          });
        } else {
          stageKey = "video-processing";
          tabContent = renderProcessing(jobForTab);
        }
      } else {
        stageKey = "video-processing";
        tabContent = renderProcessing(jobForTab);
      }
    } else {
      stageKey = "video-capture";
      tabContent = renderVideoCapture();
    }
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div>
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {parentSlug ? "New sub-post" : "New post"}
          </p>
          <h1 className="mt-1 font-serif-display text-3xl leading-tight">
            {parentSlug ? "Add a sub-post" : "Create a post"}
          </h1>
        </div>
        <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
          Text, voice, or video — every draft stays editable before publishing.
        </p>
      </header>

      {jobLoadError ? (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {jobLoadError}
        </div>
      ) : null}

      {parentSlug ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-secondary/60 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <Link2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-muted-foreground">Adding sub-post under</span>
            <Link
              href={`/wiki/${parentSlug}`}
              className="min-w-0 truncate font-medium text-heading no-underline transition-colors hover:text-primary"
            >
              {parentTitle}
            </Link>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setParentSlug(null)}
          >
            Detach as standalone post
          </Button>
        </div>
      ) : null}

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Composer mode"
          className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 p-1"
        >
          {TAB_OPTIONS.map((option) => {
            const Icon = option.icon;
            const active = activeTab === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(option.value)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  active
                    ? "text-primary-foreground"
                    : "text-muted-foreground hover:text-heading",
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="smart-composer-tab-pill"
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
        <p className="text-xs text-muted-foreground">{TAB_HINTS[activeTab]}</p>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={stageKey}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.24, ease: "easeOut" }}
        >
          {tabContent}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
