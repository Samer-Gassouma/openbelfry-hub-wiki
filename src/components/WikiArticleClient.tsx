"use client";

import { motion, useScroll, useSpring } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Link2,
  ListChecks,
  Lock,
  MessagesSquare,
  Mic,
  Paperclip,
  Plus,
  Video,
} from "lucide-react";

import type { Room, WikiPage, WikiRevision } from "@/lib/db";
import {
  accessLabel,
  categoryGroupKey,
  categoryLabel,
  formatDate,
  formatDateTime,
  isImageMedia,
  type RelatedPageMeta,
  type RevisionsResponse,
} from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { extractHeadings, Markdown } from "./Markdown";
import { Badge } from "./ui/badge";
import { VideoHighlightPlayer, VoiceNotePlayer } from "./VideoHighlightPlayer";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { useHubSession } from "./useHubSession";

interface WikiArticleClientProps {
  page: WikiPage;
  room: Room | null;
  threads: WikiPage[];
  relatedPages: RelatedPageMeta[];
  parentPage: WikiPage | null;
}

interface SnapshotData {
  title: string;
  summary: string;
  markdownBody: string;
  rules: string[];
}

function readSnapshot(snapshot: unknown): SnapshotData {
  if (!snapshot || typeof snapshot !== "object") {
    return { title: "", summary: "", markdownBody: "", rules: [] };
  }
  const record = snapshot as Record<string, unknown>;
  const body =
    typeof record.markdownBody === "string"
      ? record.markdownBody
      : typeof record.markdown_body === "string"
        ? record.markdown_body
        : "";
  const rules = Array.isArray(record.rules)
    ? record.rules.filter((rule): rule is string => typeof rule === "string")
    : [];
  return {
    title: typeof record.title === "string" ? record.title : "",
    summary: typeof record.summary === "string" ? record.summary : "",
    markdownBody: body,
    rules,
  };
}

function ArticleTabTrigger({
  value,
  active,
  children,
}: {
  value: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <TabsTrigger
      value={value}
      className="relative data-[state=active]:bg-transparent data-[state=active]:shadow-none"
    >
      {active ? (
        <motion.span
          layoutId="article-tab-pill"
          className="absolute inset-0 rounded-md bg-background shadow-sm"
          transition={{ duration: 0.18, ease: "easeOut" }}
          aria-hidden="true"
        />
      ) : null}
      <span className="relative z-10">{children}</span>
    </TabsTrigger>
  );
}

function RevisionSnapshot({ snapshot }: { snapshot: unknown }) {
  const data = readSnapshot(snapshot);
  if (
    !data.title &&
    !data.summary &&
    !data.markdownBody.trim() &&
    data.rules.length === 0
  ) {
    return (
      <p className="text-xs text-muted-foreground">
        No snapshot data is available for this revision.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div>
        <p className="text-xs font-medium text-foreground">
          {data.title || "Untitled page"}
        </p>
        {data.summary ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{data.summary}</p>
        ) : null}
      </div>
      {data.markdownBody.trim() ? (
        <div className="max-h-72 overflow-auto rounded-md border border-border bg-background p-3">
          <Markdown source={data.markdownBody} className="text-sm" />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          This revision has no body content.
        </p>
      )}
      {data.rules.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {data.rules.length} rule{data.rules.length === 1 ? "" : "s"} listed in this
          snapshot.
        </p>
      ) : null}
    </div>
  );
}

export function WikiArticleClient({
  page,
  room,
  threads,
  relatedPages,
  parentPage,
}: WikiArticleClientProps) {
  const router = useRouter();
  const { session, loading: sessionLoading } = useHubSession();
  const [tab, setTab] = useState("read");
  const [revisions, setRevisions] = useState<WikiRevision[] | null>(null);
  const [revLoading, setRevLoading] = useState(false);
  const [revError, setRevError] = useState<string | null>(null);
  const [revLoaded, setRevLoaded] = useState(false);
  const [expandedRevision, setExpandedRevision] = useState<number | null>(null);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const { scrollYProgress } = useScroll();
  const progressScale = useSpring(scrollYProgress, {
    stiffness: 380,
    damping: 40,
    restDelta: 0.001,
  });

  const headings = useMemo(
    () => extractHeadings(page.markdownBody),
    [page.markdownBody],
  );

  const resolvedActiveHeading =
    activeHeadingId && headings.some((heading) => heading.id === activeHeadingId)
      ? activeHeadingId
      : (headings[0]?.id ?? null);

  useEffect(() => {
    if (tab !== "read") return;
    if (headings.length === 0) {
      setActiveHeadingId(null);
      return;
    }
    setActiveHeadingId((current) =>
      current && headings.some((heading) => heading.id === current)
        ? current
        : headings[0].id,
    );
    const elements = headings
      .map((heading) => document.getElementById(heading.id))
      .filter((element): element is HTMLElement => Boolean(element));
    if (elements.length === 0) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const firstVisible = headings.find((heading) => visible.has(heading.id));
        if (firstVisible) setActiveHeadingId(firstVisible.id);
      },
      { rootMargin: "-88px 0px -65% 0px", threshold: 0 },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [tab, headings, page.slug]);

  useEffect(() => {
    if (tab !== "history" || revLoaded) return;
    setRevLoading(true);
    setRevError(null);
    fetch(`/api/wiki/${encodeURIComponent(page.slug)}/revisions`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Could not load revisions (${response.status}).`);
        }
        const data = (await response.json()) as RevisionsResponse;
        setRevisions(data.revisions);
      })
      .catch((error: unknown) => {
        setRevError(
          error instanceof Error ? error.message : "Could not load revisions.",
        );
      })
      .finally(() => {
        setRevLoading(false);
        setRevLoaded(true);
      });
  }, [tab, revLoaded, page.slug]);

  useEffect(() => {
    if (tab === "edit" && session?.canEdit) {
      router.push(`/wiki/${page.slug}/edit`);
    }
  }, [tab, session?.canEdit, page.slug, router]);

  function handleTabChange(next: string) {
    if (next === "edit" && session?.canEdit) {
      router.push(`/wiki/${page.slug}/edit`);
      return;
    }
    setTab(next);
  }

  function retryRevisions() {
    setRevLoaded(false);
    setRevError(null);
  }

  const spaceLabel = room
    ? room.name
    : page.locationMode === "outdoor"
      ? "Outdoor"
      : "Unassigned";

  return (
    <>
      <motion.div
        aria-hidden="true"
        style={{ scaleX: progressScale }}
        className="fixed inset-x-0 top-14 z-40 h-0.5 origin-left bg-brand"
      />
      <div className="mx-auto flex w-full max-w-[1060px] flex-col gap-10 xl:flex-row">
        <article className="min-w-0 max-w-[760px] flex-1">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground"
          >
            <Link href="/" className="hover:text-foreground hover:underline">
              Main Page
            </Link>
            <span aria-hidden="true">/</span>
            <Link
              href={`/#category-${categoryGroupKey(page.category)}`}
              className="hover:text-foreground hover:underline"
            >
              {categoryLabel(page.category)}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="truncate font-medium text-foreground">
              {page.title}
            </span>
          </nav>

          <header className="mt-4 border-b border-border pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-bold tracking-tight text-foreground">
                {page.title}
              </h1>
              {page.status !== "published" ? (
                <Badge variant="secondary" className="capitalize">
                  {page.status}
                </Badge>
              ) : null}
            </div>
            {page.summary ? (
              <p className="mt-2 text-base leading-relaxed text-muted-foreground">
                {page.summary}
              </p>
            ) : null}
            {page.entryType === "thread" && page.parentSlug ? (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-border bg-[var(--sidebar)] px-3 py-2 text-sm">
                <MessagesSquare
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="text-muted-foreground">Thread on</span>
                <Link
                  href={`/wiki/${page.parentSlug}`}
                  className="min-w-0 truncate font-medium text-brand hover:underline"
                >
                  {parentPage?.title ?? page.parentSlug}
                </Link>
              </div>
            ) : null}
          </header>

          <Tabs
            value={tab}
            onValueChange={handleTabChange}
            className="mt-4 gap-6"
          >
            <TabsList>
              <ArticleTabTrigger value="read" active={tab === "read"}>
                Read
              </ArticleTabTrigger>
              <ArticleTabTrigger value="threads" active={tab === "threads"}>
                Threads ({threads.length})
              </ArticleTabTrigger>
              <ArticleTabTrigger value="edit" active={tab === "edit"}>
                Edit
              </ArticleTabTrigger>
              <ArticleTabTrigger value="history" active={tab === "history"}>
                History
              </ArticleTabTrigger>
            </TabsList>

            <TabsContent value="read" className="space-y-6">
              {page.videoUrl ? (
                <VideoHighlightPlayer
                  videoUrl={page.videoUrl}
                  highlights={page.videoHighlights}
                  title="Walk-and-talk video"
                />
              ) : null}
              {page.audioUrl ? <VoiceNotePlayer audioUrl={page.audioUrl} /> : null}

              {page.markdownBody.trim() ? (
                <Markdown source={page.markdownBody} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No body content has been written for this page yet.
                </p>
              )}

              {page.rules.length > 0 ? (
                <section
                  aria-labelledby="rules-heading"
                  className="rounded-lg border border-border bg-[var(--sidebar)] p-4"
                >
                  <h2
                    id="rules-heading"
                    className="flex items-center gap-2 text-sm font-semibold text-foreground"
                  >
                    <ListChecks
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    Rules &amp; key points
                  </h2>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-foreground">
                    {page.rules.map((rule, index) => (
                      <li key={`${index}-${rule}`}>{rule}</li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {page.media.length > 0 ? (
                <section
                  aria-labelledby="attachments-heading"
                  className="border-t border-border pt-6"
                >
                  <h2
                    id="attachments-heading"
                    className="flex items-center gap-2 text-base font-semibold text-foreground"
                  >
                    <Paperclip
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    Attached images &amp; files
                  </h2>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    {page.media.map((item, index) =>
                      isImageMedia(item) ? (
                        <figure
                          key={`${item.url}-${index}`}
                          className="overflow-hidden rounded-lg border border-border"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.url}
                            alt={
                              item.alt ||
                              item.caption ||
                              `${page.title} attachment ${index + 1}`
                            }
                            loading="lazy"
                            className="max-h-72 w-full object-cover"
                          />
                          {item.caption || item.alt ? (
                            <figcaption className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                              {item.caption || item.alt}
                            </figcaption>
                          ) : null}
                        </figure>
                      ) : (
                        <a
                          key={`${item.url}-${index}`}
                          href={item.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-brand transition-colors hover:bg-muted/60"
                        >
                          <FileText className="size-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {item.caption ||
                              item.alt ||
                              item.url.split("/").pop() ||
                              "Attachment"}
                          </span>
                        </a>
                      ),
                    )}
                  </div>
                </section>
              ) : null}

              <section
                aria-labelledby="related-footer-heading"
                className="border-t border-border pt-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2
                    id="related-footer-heading"
                    className="flex items-center gap-2 text-base font-semibold text-foreground"
                  >
                    <Link2
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    Related threads &amp; links
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setTab("threads")}
                    >
                      <MessagesSquare aria-hidden="true" />
                      Threads ({threads.length})
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/create?parent=${page.slug}&type=thread`}>
                        <Plus aria-hidden="true" />
                        Add thread
                      </Link>
                    </Button>
                  </div>
                </div>

                {relatedPages.length > 0 ? (
                  <div className="mt-3 grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
                    {relatedPages.map((related) => (
                      <Link
                        key={related.slug}
                        href={`/wiki/${related.slug}`}
                        className="group block bg-card p-3 transition-colors duration-150 hover:bg-muted/60"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground transition-colors group-hover:text-brand">
                            {related.title}
                          </span>
                          <Badge variant="outline" className="shrink-0 text-[11px] capitalize">
                            {related.entryType}
                          </Badge>
                        </div>
                        {related.summary ? (
                          <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                            {related.summary}
                          </p>
                        ) : null}
                      </Link>
                    ))}
                    {relatedPages.length % 2 === 1 ? (
                      <div className="hidden bg-card sm:block" aria-hidden="true" />
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">
                    No linked or backlinked pages yet.
                  </p>
                )}
              </section>
            </TabsContent>

            <TabsContent value="threads" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Threads</h2>
                  <p className="text-sm text-muted-foreground">
                    Walk-and-talk videos, voice notes, and replies attached to this
                    page.
                  </p>
                </div>
                <Button asChild size="sm">
                  <Link href={`/create?parent=${page.slug}&type=thread`}>
                    <Plus aria-hidden="true" />
                    Add thread (Video / Voice / Text)
                  </Link>
                </Button>
              </div>

              {threads.length === 0 ? (
                <div className="rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center">
                  <MessagesSquare
                    className="mx-auto size-5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="mt-3 text-sm font-medium text-foreground">
                    No threads on this page yet
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Start a conversation with a video walk-and-talk, a voice note,
                    or plain text.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {threads.map((thread) => (
                    <li key={thread.id}>
                      <article className="rounded-lg border border-border bg-card p-4 transition-colors duration-150 hover:bg-muted/30">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/wiki/${thread.slug}`}
                            className="text-sm font-medium text-brand hover:underline"
                          >
                            {thread.title}
                          </Link>
                          {thread.videoUrl ? (
                            <Badge variant="secondary" className="gap-1 text-[11px]">
                              <Video className="size-3" aria-hidden="true" />
                              Video
                            </Badge>
                          ) : null}
                          {thread.audioUrl ? (
                            <Badge variant="secondary" className="gap-1 text-[11px]">
                              <Mic className="size-3" aria-hidden="true" />
                              Voice
                            </Badge>
                          ) : null}
                        </div>
                        {thread.summary ? (
                          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                            {thread.summary}
                          </p>
                        ) : null}
                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <span>{thread.authorName || "Unknown author"}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDate(thread.updatedAt)}</span>
                        </div>
                      </article>
                    </li>
                  ))}
                </ul>
              )}
            </TabsContent>

            <TabsContent value="edit">
              {sessionLoading ? (
                <div className="rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center text-sm text-muted-foreground">
                  Checking your account…
                </div>
              ) : session?.canEdit ? (
                <div className="rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    You have permission to edit this page.
                  </p>
                  <Button asChild size="sm" className="mt-3">
                    <Link href={`/wiki/${page.slug}/edit`}>Open editor</Link>
                  </Button>
                </div>
              ) : (
                <div className="rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center">
                  <Lock
                    className="mx-auto size-5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="mt-3 text-sm font-medium text-foreground">
                    Sign in with a Belfry member account to edit this page
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Members, hosts, and admins can update wiki pages.
                  </p>
                  <div className="mt-4 flex justify-center">
                    <Button asChild size="sm">
                      <a href="/api/auth/login">Sign in with Belfry</a>
                    </Button>
                  </div>
                </div>
              )}
            </TabsContent>

            <TabsContent value="history">
              <div className="space-y-3">
                {revLoading ? (
                  <p className="text-sm text-muted-foreground">
                    Loading revision history…
                  </p>
                ) : null}

                {revError ? (
                  <div
                    className="flex items-center justify-between gap-3 rounded-md border border-border bg-[var(--sidebar)] px-3 py-2 text-sm"
                    role="alert"
                  >
                    <span className="text-destructive">{revError}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={retryRevisions}
                    >
                      Retry
                    </Button>
                  </div>
                ) : null}

                {revisions && revisions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No revisions have been recorded yet.
                  </p>
                ) : null}

                {revisions && revisions.length > 0 ? (
                  <div className="overflow-hidden rounded-lg border border-border">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[var(--sidebar)] text-left text-xs tracking-wide text-muted-foreground uppercase">
                          <tr className="border-b border-border">
                            <th className="px-3 py-2.5 font-medium">Version</th>
                            <th className="px-3 py-2.5 font-medium">Author</th>
                            <th className="px-3 py-2.5 font-medium">Timestamp</th>
                            <th className="w-10 px-3 py-2.5">
                              <span className="sr-only">Snapshot preview</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {revisions.map((revision) => {
                            const open = expandedRevision === revision.id;
                            return (
                              <Fragment key={revision.id}>
                                <tr className="transition-colors duration-150 hover:bg-muted/40">
                                  <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                                    v{revision.version}
                                  </td>
                                  <td className="px-3 py-2.5 text-muted-foreground">
                                    {revision.authorName || "Unknown author"}
                                  </td>
                                  <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                                    {formatDateTime(revision.createdAt)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 px-2"
                                      onClick={() =>
                                        setExpandedRevision((current) =>
                                          current === revision.id ? null : revision.id,
                                        )
                                      }
                                      aria-expanded={open}
                                      aria-label={`Preview version ${revision.version}`}
                                    >
                                      {open ? <ChevronUp /> : <ChevronDown />}
                                      <span className="hidden sm:inline">Preview</span>
                                    </Button>
                                  </td>
                                </tr>
                                {open ? (
                                  <tr>
                                    <td
                                      colSpan={4}
                                      className="bg-[var(--sidebar)] px-3 py-3"
                                    >
                                      <RevisionSnapshot snapshot={revision.snapshot} />
                                    </td>
                                  </tr>
                                ) : null}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            </TabsContent>
          </Tabs>
        </article>

        <aside className="w-full shrink-0 space-y-6 xl:sticky xl:top-20 xl:w-[240px] xl:self-start">
          <section
            aria-label="Page details"
            className="overflow-hidden rounded-lg border border-border text-sm"
          >
            <h2 className="border-b border-border bg-[var(--sidebar)] px-3 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Quick facts
            </h2>
            <dl className="divide-y divide-border">
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Space</dt>
                <dd className="font-medium text-foreground">{spaceLabel}</dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Category</dt>
                <dd className="font-medium text-foreground">
                  {categoryLabel(page.category)}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Access</dt>
                <dd className="font-medium text-foreground">
                  {accessLabel(page.requiredRole)}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Steward</dt>
                <dd className="min-w-0 break-words font-medium text-foreground">
                  {page.stewardContact || "—"}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Last updated</dt>
                <dd className="font-medium text-foreground">
                  {formatDate(page.updatedAt)}
                </dd>
              </div>
            </dl>
          </section>

          {headings.length > 0 ? (
            <nav
              aria-label="Contents"
              className="rounded-lg border border-border p-3"
            >
              <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Contents
              </p>
              <ul className="space-y-1 text-sm">
                {headings.map((heading) => {
                  const active = heading.id === resolvedActiveHeading;
                  return (
                    <li key={heading.id} className="relative">
                      {active ? (
                        <motion.span
                          layoutId="toc-active-indicator"
                          className="absolute top-0.5 bottom-0.5 left-0 w-0.5 rounded-full bg-brand"
                          transition={{ duration: 0.18, ease: "easeOut" }}
                          aria-hidden="true"
                        />
                      ) : null}
                      <a
                        href={`#${heading.id}`}
                        onClick={() => setActiveHeadingId(heading.id)}
                        aria-current={active ? "location" : undefined}
                        className={cn(
                          "block leading-snug transition-colors",
                          heading.level === 3 ? "pl-6" : "pl-2.5",
                          active
                            ? "font-medium text-brand"
                            : "text-muted-foreground hover:text-brand hover:underline",
                        )}
                      >
                        {heading.text}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          ) : null}
        </aside>
      </div>
    </>
  );
}
