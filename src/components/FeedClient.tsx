"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Mic, Plus, Video } from "lucide-react";

import type { WikiPage } from "@/lib/db";
import { formatDate } from "@/lib/hub-constants";

import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";

interface FeedClientProps {
  entries: WikiPage[];
  parentTitles: Record<string, string>;
}

type FeedFilter = "all" | "blog" | "thread";

const FILTERS: Array<{ value: FeedFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "blog", label: "Blogs" },
  { value: "thread", label: "Threads" },
];

export function FeedClient({ entries, parentTitles }: FeedClientProps) {
  const [filter, setFilter] = useState<FeedFilter>("all");

  const counts = useMemo(
    () => ({
      all: entries.length,
      blog: entries.filter((entry) => entry.entryType === "blog").length,
      thread: entries.filter((entry) => entry.entryType === "thread").length,
    }),
    [entries],
  );

  const visibleEntries = useMemo(
    () =>
      filter === "all"
        ? entries
        : entries.filter((entry) => entry.entryType === filter),
    [entries, filter],
  );

  return (
    <div className="mx-auto max-w-3xl">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Blogs &amp; Threads
          </h1>
          <p className="mt-3 text-base leading-relaxed text-muted-foreground">
            Community recaps, project notes, and walk-and-talk replies attached to
            wiki pages.
          </p>
        </div>
        <Button asChild size="sm">
          <Link href="/create?type=blog">
            <Plus aria-hidden="true" />
            New post
          </Link>
        </Button>
      </header>

      <div className="mt-6">
        <Tabs
          value={filter}
          onValueChange={(value) => setFilter(value as FeedFilter)}
        >
          <TabsList>
            {FILTERS.map((option) => (
              <TabsTrigger key={option.value} value={option.value} className="px-3">
                {option.label} ({counts[option.value]})
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {visibleEntries.length === 0 ? (
        <div className="mt-6 rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center">
          <p className="text-sm font-medium text-foreground">Nothing here yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Start a blog post or reply to a wiki page as a thread.
          </p>
        </div>
      ) : (
        <ul className="mt-6 divide-y divide-border overflow-hidden rounded-lg border border-border">
          {visibleEntries.map((entry) => (
            <li
              key={entry.id}
              className="bg-card p-4 transition-colors duration-150 hover:bg-muted/40"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant={entry.entryType === "blog" ? "secondary" : "outline"}
                  className="text-[11px]"
                >
                  {entry.entryType === "blog" ? "Blog" : "Thread"}
                </Badge>
                {entry.videoUrl ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Video className="size-3" aria-hidden="true" />
                    Video
                  </Badge>
                ) : null}
                {entry.audioUrl ? (
                  <Badge variant="outline" className="gap-1 text-[11px]">
                    <Mic className="size-3" aria-hidden="true" />
                    Voice
                  </Badge>
                ) : null}
              </div>
              <h2 className="mt-1.5">
                <Link
                  href={`/wiki/${entry.slug}`}
                  className="text-base font-semibold text-foreground transition-colors hover:text-brand hover:underline"
                >
                  {entry.title}
                </Link>
              </h2>
              {entry.summary ? (
                <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">
                  {entry.summary}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {entry.entryType === "thread" && entry.parentSlug ? (
                  <>
                    <span>Thread on</span>
                    <Link
                      href={`/wiki/${entry.parentSlug}`}
                      className="text-brand hover:underline"
                    >
                      {parentTitles[entry.parentSlug] ?? entry.parentSlug}
                    </Link>
                    <span aria-hidden="true">·</span>
                  </>
                ) : null}
                <span>{entry.authorName || "Unknown author"}</span>
                <span aria-hidden="true">·</span>
                <span>{formatDate(entry.updatedAt)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
