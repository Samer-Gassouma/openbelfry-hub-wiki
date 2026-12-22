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
  PenLine,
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
        <p className="text-xs font-medium text-heading">
          {data.title || "Untitled post"}
        </p>
        {data.summary ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{data.summary}</p>
        ) : null}
      </div>
      {data.markdownBody.trim() ? (
        <div className="max-h-72 overflow-auto rounded-lg border border-border bg-background p-3">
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

function SubPostList({
  parentSlug,
  subPosts,
}: {
  parentSlug: string;
  subPosts: WikiPage[];
}) {
  if (subPosts.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card p-6 text-center">
        <MessagesSquare
          className="mx-auto size-5 text-muted-foreground"
          aria-hidden="true"
        />
        <p className="mt-3 text-sm font-medium text-heading">
          No sub-posts on this post yet
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Add a note, a voice memo, or a walk-and-talk video under this post —
          pick Type, Voice, or Video above.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={`/create?parent=${parentSlug}&mode=type`}>
              <PenLine aria-hidden="true" />
              Type
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href={`/create?parent=${parentSlug}&mode=voice`}>
              <Mic aria-hidden="true" />
              Voice
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href={`/create?parent=${parentSlug}&mode=video`}>
              <Video aria-hidden="true" />
              Video
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      {subPosts.map((subPost) => (
        <li key={subPost.id}>
          <article className="rounded-xl border border-border bg-card p-4 shadow-sm transition-colors duration-150 hover:border-primary/30 hover:bg-secondary/30">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/wiki/${subPost.slug}`}
                className="font-medium text-heading no-underline transition-colors hover:text-primary"
              >
                {subPost.title}
              </Link>
              {subPost.videoUrl ? (
                <Badge variant="secondary" className="gap-1 text-[11px]">
                  <Video className="size-3" aria-hidden="true" />
                  Video
                </Badge>
              ) : null}
              {subPost.audioUrl ? (
                <Badge variant="secondary" className="gap-1 text-[11px]">
                  <Mic className="size-3" aria-hidden="true" />
                  Voice
                </Badge>
              ) : null}
            </div>
            {subPost.summary ? (
              <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                {subPost.summary}
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>{subPost.authorName || "Unknown author"}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDate(subPost.updatedAt)}</span>
            </div>
          </article>
        </li>
      ))}
    </ul>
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
        className="fixed inset-x-0 top-14 z-40 h-0.5 origin-left bg-primary"
      />
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 xl:flex-row">
        <article className="min-w-0 max-w-[760px] flex-1">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground"
          >
            <Link
              href="/"
              className="no-underline transition-colors hover:text-heading"
            >
              Home
            </Link>
            <span aria-hidden="true">/</span>
            {parentPage ? (
              <>
                <Link
                  href={`/wiki/${parentPage.slug}`}
                  className="truncate no-underline transition-colors hover:text-heading"
                >
                  {parentPage.title}
                </Link>
                <span aria-hidden="true">/</span>
              </>
            ) : (
              <>
                <Link
                  href={`/#category-${categoryGroupKey(page.category)}`}
                  className="no-underline transition-colors hover:text-heading"
                >
                  {categoryLabel(page.category)}
                </Link>
                <span aria-hidden="true">/</span>
              </>
            )}
            <span className="truncate font-medium text-heading">{page.title}</span>
          </nav>

          {parentPage ? (
            <Link
              href={`/wiki/${parentPage.slug}`}
              className="group mt-4 flex items-center gap-3 rounded-xl border border-border bg-sidebar px-4 py-3 transition-colors hover:border-primary/35"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <MessagesSquare className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  Sub-post of
                </span>
                <span className="block truncate font-serif-display text-base text-heading group-hover:text-primary">
                  {parentPage.title}
                </span>
              </span>
            </Link>
          ) : null}

          <header className="mt-4 border-b border-border pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif-display text-3xl leading-tight sm:text-4xl">
                {page.title}
              </h1>
              {page.status !== "published" ? (
                <Badge variant="secondary" className="capitalize">
                  {page.status}
                </Badge>
              ) : null}
            </div>
            {page.summary ? (
              <p className="mt-2.5 text-base leading-relaxed text-muted-foreground">
                {page.summary}
              </p>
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
              <ArticleTabTrigger value="subposts" active={tab === "subposts"}>
                Sub-posts ({threads.length})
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
                  No body content has been written for this post yet.
                </p>
              )}

              {page.rules.length > 0 ? (
                <section
                  aria-labelledby="rules-heading"
                  className="rounded-xl border border-border bg-sidebar p-4"
                >
                  <h2
                    id="rules-heading"
                    className="flex items-center gap-2 font-serif-display text-base"
                  >
                    <ListChecks
                      className="size-4 text-primary"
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
                    className="flex items-center gap-2 font-serif-display text-lg"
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
                          className="overflow-hidden rounded-xl border border-border bg-card"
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
                          className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm text-primary transition-colors hover:bg-secondary/60"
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

              {/* Sub-posts always visible right below the article body */}
              <section
                aria-labelledby="subposts-heading"
                className="border-t border-border pt-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2
                      id="subposts-heading"
                      className="font-serif-display text-xl"
                    >
                      Sub-posts ({threads.length})
                    </h2>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      Notes, voice memos, and walk-and-talk videos attached to this
                      post.
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-sidebar px-3 py-2.5">
                  <span className="mr-1 inline-flex items-center gap-1.5 text-sm font-medium text-heading">
                    <Plus className="size-4 text-primary" aria-hidden="true" />
                    Add sub-post
                  </span>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/create?parent=${page.slug}&mode=type`}>
                      <PenLine aria-hidden="true" />
                      Type
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/create?parent=${page.slug}&mode=voice`}>
                      <Mic aria-hidden="true" />
                      Voice
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/create?parent=${page.slug}&mode=video`}>
                      <Video aria-hidden="true" />
                      Video
                    </Link>
                  </Button>
                </div>

                <div className="mt-4">
                  <SubPostList parentSlug={page.slug} subPosts={threads} />
                </div>
              </section>
            </TabsContent>

            <TabsContent value="subposts" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-serif-display text-xl">
                    Sub-posts ({threads.length})
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Walk-and-talk videos, voice notes, and written replies attached to
                    this post.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/create?parent=${page.slug}&mode=type`}>
                      <PenLine aria-hidden="true" />
                      Type
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/create?parent=${page.slug}&mode=voice`}>
                      <Mic aria-hidden="true" />
                      Voice
                    </Link>
                  </Button>
                  <Button asChild size="sm">
                    <Link href={`/create?parent=${page.slug}&mode=video`}>
                      <Video aria-hidden="true" />
                      Video
                    </Link>
                  </Button>
                </div>
              </div>

              <SubPostList parentSlug={page.slug} subPosts={threads} />
            </TabsContent>

            <TabsContent value="edit">
              {sessionLoading ? (
                <div className="rounded-xl border border-border bg-sidebar p-6 text-center text-sm text-muted-foreground">
                  Checking your account…
                </div>
              ) : session?.canEdit ? (
                <div className="rounded-xl border border-border bg-sidebar p-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    You have permission to edit this post.
                  </p>
                  <Button asChild size="sm" className="mt-3">
                    <Link href={`/wiki/${page.slug}/edit`}>Open editor</Link>
                  </Button>
                </div>
              ) : (
                <div className="rounded-xl border border-border bg-sidebar p-6 text-center">
                  <Lock
                    className="mx-auto size-5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="mt-3 text-sm font-medium text-heading">
                    Sign in with a Belfry member account to edit this post
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Members, hosts, and admins can update posts and sub-posts.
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
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-sidebar px-3 py-2 text-sm"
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
                  <div className="overflow-hidden rounded-xl border border-border bg-card">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-sidebar text-left text-xs tracking-wide text-muted-foreground uppercase">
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
                                <tr className="transition-colors duration-150 hover:bg-secondary/40">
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
                                      className="bg-sidebar px-3 py-3"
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

        <aside className="w-full shrink-0 space-y-5 xl:sticky xl:top-20 xl:w-[260px] xl:self-start">
          <section
            aria-label="Post details"
            className="overflow-hidden rounded-xl border border-border bg-card text-sm"
          >
            <h2 className="border-b border-border bg-sidebar px-3 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Quick facts
            </h2>
            <dl className="divide-y divide-border">
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Space</dt>
                <dd className="font-medium text-heading">{spaceLabel}</dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Category</dt>
                <dd className="font-medium text-heading">
                  {categoryLabel(page.category)}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Access</dt>
                <dd className="font-medium text-heading">
                  {accessLabel(page.requiredRole)}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Steward</dt>
                <dd className="min-w-0 break-words font-medium text-heading">
                  {page.stewardContact || "—"}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_1fr] gap-x-2 px-3 py-2">
                <dt className="text-muted-foreground">Last updated</dt>
                <dd className="font-medium text-heading">
                  {formatDate(page.updatedAt)}
                </dd>
              </div>
            </dl>
          </section>

          {headings.length > 0 ? (
            <nav
              aria-label="Contents"
              className="rounded-xl border border-border bg-card p-3"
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
                          className="absolute top-0.5 bottom-0.5 left-0 w-0.5 rounded-full bg-primary"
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
                            ? "font-medium text-primary"
                            : "text-muted-foreground hover:text-primary",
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

          <section
            aria-labelledby="rail-related-heading"
            className="rounded-xl border border-border bg-card p-3"
          >
            <h2
              id="rail-related-heading"
              className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            >
              <Link2 className="size-3.5" aria-hidden="true" />
              Related Posts
            </h2>
            {relatedPages.length > 0 ? (
              <ul className="space-y-1">
                {relatedPages.map((related) => (
                  <li key={related.slug}>
                    <Link
                      href={`/wiki/${related.slug}`}
                      className="group block rounded-lg px-2 py-1.5 no-underline transition-colors hover:bg-secondary/60"
                    >
                      <span className="flex items-start gap-1.5">
                        <span className="min-w-0 flex-1 text-sm font-medium leading-snug text-heading group-hover:text-primary">
                          {related.title}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>
                          {related.entryType === "thread" ? "Sub-post" : "Post"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{categoryLabel(related.category)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-1 text-xs text-muted-foreground">
                No linked or backlinked posts yet.
              </p>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
