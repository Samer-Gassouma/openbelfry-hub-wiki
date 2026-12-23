"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Clock, MessagesSquare, Plus, User } from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { formatDate } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useHubSession } from "./useHubSession";

export interface FeedCategory {
  id: string;
  name: string;
  slug: string;
  description?: string;
  color?: string;
  icon?: string;
}

interface CategoryFeedClientProps {
  category: FeedCategory;
  initialPosts: WikiPage[];
  rooms: Room[];
  threadCounts: Record<string, number>;
}

type FeedSort = "latest" | "oldest" | "title";

const SORT_OPTIONS: Array<{ value: FeedSort; label: string }> = [
  { value: "latest", label: "Latest first" },
  { value: "oldest", label: "Oldest" },
  { value: "title", label: "Title A–Z" },
];

function compareNewestFirst(a: WikiPage, b: WikiPage): number {
  const createdCompare = (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  if (createdCompare !== 0) return createdCompare;
  const updatedCompare = (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
  if (updatedCompare !== 0) return updatedCompare;
  return a.title.localeCompare(b.title);
}

export function CategoryFeedClient({
  category,
  initialPosts,
  rooms,
  threadCounts,
}: CategoryFeedClientProps) {
  const { session } = useHubSession();
  const canCreate = Boolean(session?.authenticated && session?.canEdit);
  const [sort, setSort] = useState<FeedSort>("latest");

  const accent = category.color || "var(--sage)";

  const roomsById = useMemo(() => {
    const map = new Map<string, Room>();
    for (const room of rooms) map.set(room.id, room);
    return map;
  }, [rooms]);

  const sortedPosts = useMemo(() => {
    const list = [...initialPosts];
    if (sort === "title") {
      return list.sort((a, b) => a.title.localeCompare(b.title));
    }
    return list.sort((a, b) =>
      sort === "oldest" ? -compareNewestFirst(a, b) : compareNewestFirst(a, b),
    );
  }, [initialPosts, sort]);

  const postCount = initialPosts.length;

  return (
    <div className="mx-auto w-full min-w-0 max-w-[860px] overflow-x-hidden">
      <header
        className="w-full max-w-full rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6"
        style={{ borderTopColor: accent, borderTopWidth: 3 }}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                className="size-3 shrink-0 rounded-full"
                style={{ backgroundColor: accent }}
                aria-hidden="true"
              />
              <span
                className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: `color-mix(in srgb, ${accent} 15%, transparent)`,
                  color: accent,
                }}
              >
                Category
              </span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                c/{category.slug}
              </span>
            </div>
            <h1 className="mt-2 font-serif-display text-2xl leading-tight break-words sm:text-3xl">
              {category.name}
            </h1>
            {category.description ? (
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed break-words text-muted-foreground">
                {category.description}
              </p>
            ) : null}
            <p className="mt-2 text-xs font-medium text-muted-foreground tabular-nums">
              {postCount} post{postCount === 1 ? "" : "s"}
            </p>
          </div>

          {canCreate ? (
            <Button asChild className="w-full shadow-sm sm:w-auto">
              <Link
                href={`/create?categoryId=${encodeURIComponent(category.id)}`}
                className="no-underline"
              >
                <Plus aria-hidden="true" />
                New post
              </Link>
            </Button>
          ) : null}
        </div>
      </header>

      <div className="mt-5 flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Sort posts"
          className="no-scrollbar inline-flex max-w-full items-center gap-1 self-start overflow-x-auto rounded-full border border-border bg-secondary/60 p-1 sm:flex-wrap sm:overflow-visible"
        >
          {SORT_OPTIONS.map((option) => {
            const active = sort === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSort(option.value)}
                className={cn(
                  "inline-flex min-h-[40px] shrink-0 items-center rounded-full px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:min-h-0",
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-heading",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          {sort === "latest"
            ? "Newest posts first"
            : sort === "oldest"
              ? "Oldest posts first"
              : "Sorted by title"}
        </p>
      </div>

      {sortedPosts.length === 0 ? (
        <section
          aria-label="Empty category"
          className="mt-4 w-full max-w-full rounded-2xl border border-dashed border-border bg-card px-4 py-10 text-center shadow-sm sm:px-6 sm:py-12"
        >
          <span
            className="mx-auto flex size-11 items-center justify-center rounded-full"
            style={{ backgroundColor: `color-mix(in srgb, ${accent} 15%, transparent)` }}
            aria-hidden="true"
          >
            <span className="size-3 rounded-full" style={{ backgroundColor: accent }} />
          </span>
          <h2 className="mt-3 font-serif-display text-xl">
            No posts in {category.name} yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">
            Be the first to share a guide, note, or question in this category.
          </p>
          {canCreate ? (
            <div className="mt-4">
              <Button asChild>
                <Link
                  href={`/create?categoryId=${encodeURIComponent(category.id)}`}
                  className="no-underline"
                >
                  <Plus aria-hidden="true" />
                  New post
                </Link>
              </Button>
            </div>
          ) : null}
        </section>
      ) : (
        <div className="mt-4 min-w-0 space-y-3">
          {sortedPosts.map((page) => {
            const room = page.roomId ? roomsById.get(page.roomId) : undefined;
            const threadCount = threadCounts[page.slug] ?? 0;
            return (
              <article
                key={page.id}
                className="min-w-0 max-w-full rounded-xl border border-border bg-card p-4 shadow-sm transition-all duration-150 hover:border-primary/35 hover:shadow-md"
              >
                <Link
                  href={`/wiki/${page.slug}`}
                  className="group block min-w-0 no-underline"
                >
                  <h2 className="text-base font-semibold leading-snug break-words text-heading transition-colors group-hover:text-primary">
                    {page.title}
                  </h2>
                  {page.summary ? (
                    <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed break-words text-muted-foreground">
                      {page.summary}
                    </p>
                  ) : null}
                </Link>

                <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                  {room ? (
                    <Badge variant="outline" className="text-[11px] font-normal">
                      {room.name}
                    </Badge>
                  ) : null}
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3" aria-hidden="true" />
                    {formatDate(page.createdAt || page.updatedAt)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <User className="size-3" aria-hidden="true" />
                    {page.authorName?.trim() || "Member"}
                  </span>
                  {threadCount > 0 ? (
                    <Badge
                      variant="outline"
                      className="gap-1 text-[11px] font-normal"
                      title={`${threadCount} sub-post${threadCount === 1 ? "" : "s"}`}
                    >
                      <MessagesSquare className="size-3" aria-hidden="true" />
                      {threadCount} sub-post{threadCount === 1 ? "" : "s"}
                    </Badge>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
