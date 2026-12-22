"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  X,
} from "lucide-react";

import { Button } from "./ui/button";
import { useHubSession } from "./useHubSession";

export type PostJobMode = "voice" | "video";
export type PostJobStatus = "queued" | "processing" | "ready" | "failed";

export interface RelatedPostItem {
  title: string;
  slug: string;
  url: string;
  snippet: string;
  score: number;
}

export interface VideoFrameItem {
  index: number;
  time_sec?: number;
  timeSec?: number;
  image_url?: string;
  imageUrl?: string;
  url?: string;
  label: string;
  caption: string;
  box_2d?: number[];
  box2d?: number[];
}

export interface PostJobResult {
  title?: string;
  summary?: string;
  markdown?: string;
  content_markdown?: string;
  transcript?: string;
  overview?: string;
  audio_url?: string | null;
  audioUrl?: string | null;
  video_url?: string | null;
  videoUrl?: string | null;
  duration_sec?: number;
  durationSec?: number;
  frames?: VideoFrameItem[];
  screenshots?: VideoFrameItem[];
  related_posts?: RelatedPostItem[];
  relatedPosts?: RelatedPostItem[];
  analysis_source?: string;
  analysisSource?: string;
}

export interface PostJob {
  id: string;
  mode: PostJobMode;
  status: PostJobStatus;
  stage: string;
  progress: number;
  roomId?: string | null;
  room_id?: string | null;
  authorId?: string | null;
  author_id?: string | null;
  inputMediaPath?: string;
  input_media_path?: string;
  inputMediaUrl?: string | null;
  input_media_url?: string | null;
  result?: PostJobResult | null;
  resultJson?: string | null;
  result_json?: string | null;
  errorMessage?: string | null;
  error_message?: string | null;
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
  updated_at?: string;
  seenAt?: string | null;
  seen_at?: string | null;
}

export function postJobSeenAt(job: PostJob): string | null {
  return job.seenAt ?? job.seen_at ?? null;
}

export function postJobError(job: PostJob): string | null {
  return job.errorMessage ?? job.error_message ?? null;
}

export function postJobInputMediaUrl(job: PostJob): string | null {
  return job.inputMediaUrl ?? job.input_media_url ?? null;
}

export function postJobResult(job: PostJob): PostJobResult | null {
  if (job.result && typeof job.result === "object") return job.result;
  const raw = job.resultJson ?? job.result_json ?? null;
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as PostJobResult;
    }
  } catch {
    // Ignore malformed result payloads.
  }
  return null;
}

const STAGE_LABELS: Record<string, string> = {
  queued: "Queued",
  transcribing: "Transcribing audio",
  summarizing: "Writing the draft",
  finding_related: "Finding related posts",
  finalizing: "Finalizing draft",
  extracting_audio: "Extracting audio",
  extracting_frames: "Extracting keyframes",
  analyzing_frames: "Analyzing keyframes",
  rendering_screenshots: "Rendering annotated screenshots",
  writing_post: "Writing the post",
  ready: "Ready",
  failed: "Failed",
};

export function postJobStageLabel(stage: string | null | undefined): string {
  if (!stage) return "Queued";
  return STAGE_LABELS[stage] ?? stage.replace(/[_-]+/g, " ");
}

export function postJobStatusLabel(status: PostJobStatus): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "processing":
      return "Processing";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return status;
  }
}

export function isPostJobActive(job: PostJob): boolean {
  return job.status === "queued" || job.status === "processing";
}

interface JobNotification {
  id: string;
  jobId: string;
  kind: "ready" | "failed";
  title: string;
  message: string;
}

interface PostJobsContextValue {
  jobs: PostJob[];
  unseenCount: number;
  loading: boolean;
  refresh: () => Promise<void>;
  markSeen: (id: string) => Promise<void>;
  retryJob: (id: string) => Promise<void>;
  trackJob: (job: PostJob) => void;
  requestNotificationPermission: () => Promise<void>;
}

const PostJobsContext = createContext<PostJobsContextValue | null>(null);

function notifyBrowser(title: string, message: string, jobId: string, isReady: boolean) {
  if (typeof document === "undefined" || !document.hidden) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const notification = new Notification(title, {
      body: message,
      tag: `post-job-${jobId}`,
      icon: "/valley-logo.png",
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
      if (isReady) {
        window.location.assign(`/create?jobId=${encodeURIComponent(jobId)}`);
      }
    };
  } catch {
    // Browser notifications are best-effort only.
  }
}

export function PostJobsProvider({ children }: { children: ReactNode }) {
  const { session } = useHubSession();
  const canUseJobs = Boolean(session?.authenticated && session?.canEdit);
  const [jobs, setJobs] = useState<PostJob[]>([]);
  const [unseenCount, setUnseenCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState<JobNotification[]>([]);

  const jobsRef = useRef<PostJob[]>([]);
  const statusMapRef = useRef<Map<string, PostJobStatus>>(new Map());
  const initializedRef = useRef(false);

  const applyJobs = useCallback((nextJobs: PostJob[], nextUnseen?: number) => {
    jobsRef.current = nextJobs;
    setJobs(nextJobs);
    const unseen =
      typeof nextUnseen === "number"
        ? nextUnseen
        : nextJobs.filter((job) => !postJobSeenAt(job)).length;
    setUnseenCount(unseen);
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const pushNotification = useCallback(
    (notification: JobNotification) => {
      setNotifications((current) => {
        const withoutDuplicate = current.filter(
          (entry) =>
            !(
              entry.jobId === notification.jobId &&
              entry.kind === notification.kind
            ),
        );
        return [...withoutDuplicate.slice(-2), notification];
      });
      if (notification.kind === "ready") {
        window.setTimeout(() => dismissNotification(notification.id), 12000);
      }
    },
    [dismissNotification],
  );

  const refresh = useCallback(async () => {
    if (!canUseJobs) return;
    try {
      const response = await fetch("/api/posts/jobs", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return;
      const data = (await response.json().catch(() => null)) as
        | { jobs?: PostJob[]; unseenCount?: number }
        | null;
      if (!data) return;

      const nextJobs = Array.isArray(data.jobs) ? data.jobs : [];
      const previousStatuses = statusMapRef.current;
      const nextStatuses = new Map(nextJobs.map((job) => [job.id, job.status]));

      if (initializedRef.current) {
        for (const job of nextJobs) {
          if (job.status !== "ready" && job.status !== "failed") continue;
          const previousStatus = previousStatuses.get(job.id);
          const transitioned = previousStatus !== undefined && previousStatus !== job.status;
          const appearedTerminal = previousStatus === undefined && !postJobSeenAt(job);
          if (!transitioned && !appearedTerminal) continue;
          if (job.status === "ready" && postJobSeenAt(job)) continue;

          const isVideo = job.mode === "video";
          const result = postJobResult(job);
          if (job.status === "ready") {
            const title = isVideo ? "Video post draft ready" : "Voice post draft ready";
            const message =
              result?.title?.trim() ||
              (isVideo
                ? "Your video post draft is ready to review and publish."
                : "Your voice post draft is ready to review and publish.");
            pushNotification({
              id: `${job.id}:ready:${job.updatedAt ?? job.updated_at ?? job.progress}`,
              jobId: job.id,
              kind: "ready",
              title,
              message,
            });
            notifyBrowser(title, message, job.id, true);
          } else {
            const title = isVideo
              ? "Video post processing failed"
              : "Voice post processing failed";
            const message = postJobError(job) || "Processing failed.";
            pushNotification({
              id: `${job.id}:failed:${job.updatedAt ?? job.updated_at ?? job.progress}`,
              jobId: job.id,
              kind: "failed",
              title,
              message,
            });
            notifyBrowser(title, message, job.id, false);
          }
        }
      }

      statusMapRef.current = nextStatuses;
      initializedRef.current = true;
      applyJobs(
        nextJobs,
        typeof data.unseenCount === "number" ? data.unseenCount : undefined,
      );
    } catch {
      // Keep the last known state when the network is unavailable.
    } finally {
      setLoading(false);
    }
  }, [applyJobs, pushNotification, canUseJobs]);

  const trackJob = useCallback(
    (job: PostJob) => {
      if (!canUseJobs) return;
      statusMapRef.current.set(job.id, job.status);
      const current = jobsRef.current;
      const next = [job, ...current.filter((existing) => existing.id !== job.id)];
      applyJobs(next);
      void refresh();
    },
    [applyJobs, refresh, canUseJobs],
  );

  const markSeen = useCallback(
    async (id: string) => {
      if (!canUseJobs) return;
      const now = new Date().toISOString();
      const current = jobsRef.current;
      const target = current.find((job) => job.id === id);
      if (target && !postJobSeenAt(target)) {
        applyJobs(
          current.map((job) =>
            job.id === id ? { ...job, seenAt: now, seen_at: now } : job,
          ),
        );
      }
      try {
        const response = await fetch(
          `/api/posts/jobs/${encodeURIComponent(id)}/seen`,
          {
            method: "POST",
            headers: { Accept: "application/json" },
          },
        );
        if (response.ok) {
          const data = (await response.json().catch(() => null)) as
            | { job?: PostJob }
            | null;
          if (data?.job) {
            const latest = jobsRef.current.map((job) =>
              job.id === id ? data.job! : job,
            );
            applyJobs(latest);
          }
        }
      } catch {
        // The optimistic state remains if the request fails.
      }
    },
    [applyJobs, canUseJobs],
  );

  const retryJob = useCallback(
    async (id: string) => {
      if (!canUseJobs) return;
      try {
        const response = await fetch(
          `/api/posts/jobs/${encodeURIComponent(id)}/retry`,
          {
            method: "POST",
            headers: { Accept: "application/json" },
          },
        );
        const data = (await response.json().catch(() => null)) as
          | { job?: PostJob }
          | null;
        if (!response.ok || !data?.job) {
          void refresh();
          return;
        }
        setNotifications((current) =>
          current.filter((entry) => entry.jobId !== id),
        );
        statusMapRef.current.set(id, data.job.status);
        const current = jobsRef.current;
        const exists = current.some((job) => job.id === id);
        const next = exists
          ? current.map((job) => (job.id === id ? data.job! : job))
          : [data.job, ...current];
        applyJobs(next);
        void refresh();
      } catch {
        void refresh();
      }
    },
    [applyJobs, refresh, canUseJobs],
  );

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === "undefined" || typeof Notification === "undefined") return;
    if (Notification.permission !== "default") return;
    try {
      await Notification.requestPermission();
    } catch {
      // Permission prompts may be blocked outside a user gesture.
    }
  }, []);

  // Initial fetch plus polling: 3s while jobs are active, 20s otherwise.
  useEffect(() => {
    if (!canUseJobs) {
      jobsRef.current = [];
      statusMapRef.current = new Map();
      initializedRef.current = false;
      setJobs([]);
      setUnseenCount(0);
      setLoading(false);
      return;
    }
    setLoading(true);
    void refresh();
  }, [canUseJobs, refresh]);

  const hasActive = useMemo(() => jobs.some(isPostJobActive), [jobs]);

  useEffect(() => {
    if (!canUseJobs || loading) return;
    const interval = window.setInterval(
      () => {
        void refresh();
      },
      hasActive ? 3000 : 20000,
    );
    return () => window.clearInterval(interval);
  }, [canUseJobs, hasActive, loading, refresh]);

  // Refresh promptly when the tab becomes visible again.
  useEffect(() => {
    if (!canUseJobs) return;
    function handleVisibility() {
      if (!document.hidden) void refresh();
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [canUseJobs, refresh]);

  const value = useMemo<PostJobsContextValue>(
    () => ({
      jobs,
      unseenCount,
      loading,
      refresh,
      markSeen,
      retryJob,
      trackJob,
      requestNotificationPermission,
    }),
    [
      jobs,
      unseenCount,
      loading,
      refresh,
      markSeen,
      retryJob,
      trackJob,
      requestNotificationPermission,
    ],
  );

  return (
    <PostJobsContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed top-16 right-4 z-[95] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
        aria-live="polite"
        aria-atomic="false"
      >
        <AnimatePresence initial={false}>
          {notifications.map((notification) => (
            <motion.div
              key={notification.id}
              initial={{ opacity: 0, y: -10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              role="status"
              className="pointer-events-auto rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl"
            >
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 shrink-0" aria-hidden="true">
                  {notification.kind === "ready" ? (
                    <CheckCircle2 className="size-4 text-primary" />
                  ) : (
                    <AlertCircle className="size-4 text-destructive" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-heading">
                    {notification.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed break-words text-muted-foreground">
                    {notification.message}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {notification.kind === "ready" ? (
                      <Button asChild size="sm" className="h-7 px-2.5 text-xs">
                        <Link
                          href={`/create?jobId=${encodeURIComponent(notification.jobId)}`}
                          onClick={() => dismissNotification(notification.id)}
                          className="no-underline"
                        >
                          Open to review &amp; publish
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          void retryJob(notification.jobId);
                        }}
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        Retry
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => dismissNotification(notification.id)}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissNotification(notification.id)}
                  className="shrink-0 rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label="Dismiss notification"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </PostJobsContext.Provider>
  );
}

export function usePostJobs(): PostJobsContextValue {
  const context = useContext(PostJobsContext);
  if (!context) {
    throw new Error("usePostJobs must be used within a PostJobsProvider.");
  }
  return context;
}
