"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  Check,
  Loader2,
  Mic,
  RefreshCw,
  RotateCcw,
  Video,
} from "lucide-react";

import { cn } from "@/lib/utils";

import {
  isPostJobActive,
  postJobError,
  postJobResult,
  postJobSeenAt,
  postJobStageLabel,
  postJobStatusLabel,
  usePostJobs,
  type PostJob,
  type PostJobStatus,
} from "./PostJobsContext";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useHubSession } from "./useHubSession";

function jobTitle(job: PostJob): string {
  const result = postJobResult(job);
  const title = result?.title?.trim();
  if (title) return title;
  return job.mode === "video" ? "Video post" : "Voice post";
}

function statusBadgeClass(status: PostJobStatus): string {
  switch (status) {
    case "ready":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
    case "failed":
      return "border-destructive/30 bg-destructive/10 text-destructive";
    default:
      return "border-glow/50 bg-glow/15 text-terracotta";
  }
}

function progressWidth(job: PostJob): number {
  if (job.status === "ready" || job.status === "failed") return 100;
  const progress = Math.max(0, Math.min(100, job.progress ?? 0));
  return Math.max(progress, job.status === "queued" ? 4 : 6);
}

function statusLine(job: PostJob): string {
  if (job.status === "ready") return "Draft ready to review";
  if (job.status === "failed") return "Processing failed";
  return postJobStageLabel(job.stage);
}

export function PostJobsBell() {
  const { session } = useHubSession();
  const { jobs, unseenCount, refresh, markSeen, retryJob } = usePostJobs();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingSeen, setPendingSeen] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const activeCount = useMemo(() => jobs.filter(isPostJobActive).length, [jobs]);

  const sortedJobs = useMemo(() => {
    const rank = (status: PostJobStatus): number =>
      status === "queued" || status === "processing"
        ? 0
        : status === "failed"
          ? 1
          : 2;
    return [...jobs].sort((left, right) => {
      const rankDiff = rank(left.status) - rank(right.status);
      if (rankDiff !== 0) return rankDiff;
      const leftTime =
        left.updatedAt ?? left.updated_at ?? left.createdAt ?? left.created_at ?? "";
      const rightTime =
        right.updatedAt ?? right.updated_at ?? right.createdAt ?? right.created_at ?? "";
      return rightTime.localeCompare(leftTime);
    });
  }, [jobs]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleMarkSeen(id: string) {
    if (pendingSeen) return;
    setPendingSeen(id);
    try {
      await markSeen(id);
    } finally {
      setPendingSeen(null);
    }
  }

  async function handleRetry(id: string) {
    if (pendingRetry) return;
    setPendingRetry(id);
    try {
      await retryJob(id);
    } finally {
      setPendingRetry(null);
    }
  }

  function handleOpenDraft(id: string) {
    setOpen(false);
    void markSeen(id);
  }

  const ariaLabel =
    activeCount > 0
      ? `Background post jobs (${activeCount} processing)`
      : unseenCount > 0
        ? `Background post jobs (${unseenCount} unseen)`
        : "Background post jobs";

  if (!session?.authenticated || !session?.canEdit) return null;

  return (
    <div className="relative" ref={containerRef}>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="relative size-8 border-border bg-card/70 shadow-none hover:bg-secondary"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Background post drafts"
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) void handleRefresh();
        }}
      >
        <Bell className="size-4" aria-hidden="true" />
        {activeCount > 0 ? (
          <span
            className="absolute -top-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-full bg-background"
            aria-hidden="true"
          >
            <span className="size-2.5 animate-spin rounded-full border-2 border-glow border-t-transparent" />
          </span>
        ) : unseenCount > 0 ? (
          <span
            className="absolute -top-1 -right-1 inline-flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-destructive-foreground tabular-nums"
            aria-hidden="true"
          >
            {unseenCount > 9 ? "9+" : unseenCount}
          </span>
        ) : null}
      </Button>

      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {open ? (
                <motion.div
                  key="post-jobs-popover"
                  ref={popoverRef}
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.16, ease: "easeOut" }}
                  role="dialog"
                  aria-label="Background post jobs"
                  className="fixed top-16 right-3 z-[80] w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl sm:right-4"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-serif-display text-sm text-heading">
                        Background drafts
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {activeCount > 0
                          ? `${activeCount} processing`
                          : unseenCount > 0
                            ? `${unseenCount} unseen`
                            : "All caught up"}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      onClick={() => void handleRefresh()}
                      aria-label="Refresh background jobs"
                      title="Refresh"
                    >
                      <RefreshCw
                        className={cn("size-3.5", refreshing && "animate-spin")}
                        aria-hidden="true"
                      />
                    </Button>
                  </div>

                  {sortedJobs.length === 0 ? (
                    <div className="px-4 py-6 text-center">
                      <p className="text-sm font-medium text-heading">
                        No background jobs yet
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Start a voice or video post and it will keep processing here.
                      </p>
                      <div className="mt-3 flex justify-center gap-2">
                        <Button
                          asChild
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                        >
                          <Link
                            href="/create?mode=voice"
                            onClick={() => setOpen(false)}
                            className="no-underline"
                          >
                            Voice post
                          </Link>
                        </Button>
                        <Button
                          asChild
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                        >
                          <Link
                            href="/create?mode=video"
                            onClick={() => setOpen(false)}
                            className="no-underline"
                          >
                            Video post
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto">
                      {sortedJobs.map((job) => {
                        const seen = Boolean(postJobSeenAt(job));
                        const error = postJobError(job);
                        return (
                          <li key={job.id} className="px-4 py-3">
                            <div className="flex items-start gap-2.5">
                              <span
                                className={cn(
                                  "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
                                  job.mode === "video"
                                    ? "bg-glow/20 text-terracotta"
                                    : "bg-sage/15 text-primary",
                                )}
                                aria-hidden="true"
                              >
                                {job.mode === "video" ? (
                                  <Video className="size-4" />
                                ) : (
                                  <Mic className="size-4" />
                                )}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-2">
                                  <p className="min-w-0 truncate text-sm font-medium text-heading">
                                    {jobTitle(job)}
                                  </p>
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "shrink-0 text-[10px] font-medium",
                                      statusBadgeClass(job.status),
                                    )}
                                  >
                                    {postJobStatusLabel(job.status)}
                                  </Badge>
                                </div>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  {statusLine(job)}
                                  {job.status === "queued" || job.status === "processing"
                                    ? ` · ${job.progress}%`
                                    : ""}
                                </p>
                                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                                  <motion.div
                                    className={cn(
                                      "h-full rounded-full",
                                      job.status === "failed"
                                        ? "bg-destructive"
                                        : job.status === "ready"
                                          ? "bg-primary"
                                          : "bg-glow",
                                    )}
                                    initial={false}
                                    animate={{ width: `${progressWidth(job)}%` }}
                                    transition={{ duration: 0.35, ease: "easeOut" }}
                                  />
                                </div>

                                {job.status === "failed" && error ? (
                                  <p
                                    className="mt-2 text-[11px] leading-relaxed break-words text-destructive"
                                    role="alert"
                                  >
                                    {error}
                                  </p>
                                ) : null}

                                {job.status === "ready" ? (
                                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                    <Button
                                      asChild
                                      size="sm"
                                      className="h-7 px-2 text-xs"
                                    >
                                      <Link
                                        href={`/create?jobId=${encodeURIComponent(job.id)}`}
                                        onClick={() => handleOpenDraft(job.id)}
                                        className="no-underline"
                                      >
                                        Open Draft
                                      </Link>
                                    </Button>
                                    {!seen ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => void handleMarkSeen(job.id)}
                                        disabled={pendingSeen === job.id}
                                      >
                                        {pendingSeen === job.id ? (
                                          <Loader2
                                            className="size-3 animate-spin"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <Check
                                            className="size-3.5"
                                            aria-hidden="true"
                                          />
                                        )}
                                        Mark seen
                                      </Button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-1 text-[11px] text-muted-foreground">
                                        <Check className="size-3" aria-hidden="true" />
                                        Seen
                                      </span>
                                    )}
                                  </div>
                                ) : null}

                                {job.status === "failed" ? (
                                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-xs"
                                      onClick={() => void handleRetry(job.id)}
                                      disabled={pendingRetry === job.id}
                                    >
                                      {pendingRetry === job.id ? (
                                        <Loader2
                                          className="size-3 animate-spin"
                                          aria-hidden="true"
                                        />
                                      ) : (
                                        <RotateCcw
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                      )}
                                      Retry
                                    </Button>
                                    {!seen ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => void handleMarkSeen(job.id)}
                                        disabled={pendingSeen === job.id}
                                      >
                                        Mark seen
                                      </Button>
                                    ) : null}
                                  </div>
                                ) : null}

                                {job.status === "queued" ||
                                job.status === "processing" ? (
                                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                                    <Loader2
                                      className="size-3 animate-spin"
                                      aria-hidden="true"
                                    />
                                    Working in the background
                                  </p>
                                ) : null}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </div>
  );
}
