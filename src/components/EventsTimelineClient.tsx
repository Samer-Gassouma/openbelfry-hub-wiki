"use client";

import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  MapPin,
  Radio,
  Search,
  Sparkles,
} from "lucide-react";

import type {
  TimelineEvent,
  TimelineEventSource,
  TimelineEventStatus,
} from "@/lib/timeline";
import { cn } from "@/lib/utils";

interface EventsTimelineClientProps {
  initialEvents: TimelineEvent[];
  liveCount: number;
  updatedAt: string;
}

type TimelineFilter = "all" | "upcoming" | "past";

const FILTERS: Array<{ key: TimelineFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "upcoming", label: "Upcoming" },
  { key: "past", label: "Past" },
];

const STATUS_LABELS: Record<TimelineEventStatus, string> = {
  upcoming: "Upcoming",
  happening: "Happening",
  past: "Past",
};

const SOURCE_LABELS: Record<TimelineEventSource, string> = {
  live_feed: "Live Feed",
  wiki_post: "Wiki Post",
  milestone: "Hub Milestone",
};

function formatTodayLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatUpdatedLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

function SourceIcon({ source }: { source: TimelineEventSource }) {
  if (source === "live_feed") {
    return <Radio className="size-3" aria-hidden="true" />;
  }
  if (source === "wiki_post") {
    return <BookOpen className="size-3" aria-hidden="true" />;
  }
  return <Sparkles className="size-3" aria-hidden="true" />;
}

function StatusPill({ status }: { status: TimelineEventStatus }) {
  if (status === "happening") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-terracotta/30 bg-terracotta/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-terracotta">
        <span className="relative flex size-1.5" aria-hidden="true">
          <span className="absolute inline-flex size-full rounded-full bg-terracotta/60 motion-safe:animate-ping" />
          <span className="relative inline-flex size-1.5 rounded-full bg-terracotta" />
        </span>
        {STATUS_LABELS[status]}
      </span>
    );
  }
  if (status === "upcoming") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-primary dark:border-sage/30 dark:bg-sage/15 dark:text-foreground">
        <Sparkles className="size-3" aria-hidden="true" />
        {STATUS_LABELS[status]}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-muted/70 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
      {STATUS_LABELS[status]}
    </span>
  );
}

function SourceBadge({ source }: { source: TimelineEventSource }) {
  const tone =
    source === "live_feed"
      ? "border-sage/35 bg-sage/10 text-primary dark:border-sage/40 dark:bg-sage/15 dark:text-foreground"
      : source === "wiki_post"
        ? "border-primary/20 bg-card/80 text-heading dark:border-sage/25"
        : "border-border bg-background/70 text-muted-foreground";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium",
        tone,
      )}
    >
      <SourceIcon source={source} />
      {SOURCE_LABELS[source]}
    </span>
  );
}

function EventCard({ event, index }: { event: TimelineEvent; index: number }) {
  const isHappening = event.status === "happening";
  const isPast = event.status === "past";

  const markerClass = isPast
    ? "size-3.5 rounded-full border-2 border-terracotta/45 bg-card dark:border-terracotta/60"
    : isHappening
      ? "size-4 rounded-full bg-primary ring-4 ring-terracotta/30"
      : "size-4 rounded-full bg-primary ring-4 ring-primary/15";

  const href = event.href?.trim() || null;
  const isExternal = Boolean(href && (event.external || /^https?:\/\//i.test(href)));
  const primaryLabel = isExternal
    ? "View event"
    : href?.startsWith("/wiki/")
      ? "Read wiki post"
      : "Open details";
  const relatedHref =
    event.relatedPostSlug && href !== `/wiki/${event.relatedPostSlug}`
      ? `/wiki/${event.relatedPostSlug}`
      : null;

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{
        duration: 0.32,
        delay: Math.min(index, 8) * 0.035,
        ease: [0.16, 1, 0.3, 1],
      }}
      className="relative flex min-w-0 max-w-full gap-2 sm:gap-4"
    >
      <div className="relative z-10 flex w-8 shrink-0 justify-center pt-5">
        <span className={markerClass} aria-hidden="true" />
      </div>

      <article
        className={cn(
          "group min-w-0 flex-1 rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-primary/30 dark:hover:border-sage/40 sm:p-6",
          isPast && "bg-card/80",
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/80 px-2.5 py-1 text-xs font-semibold text-heading">
            <CalendarDays className="size-3.5 text-primary" aria-hidden="true" />
            {event.dateLabel}
          </span>
          <StatusPill status={event.status} />
          <SourceBadge source={event.source} />
          <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5 shrink-0 text-sage" aria-hidden="true" />
            <span className="truncate">{event.location}</span>
          </span>
        </div>

        <h3 className="mt-3 font-serif-display text-xl leading-snug text-heading transition-colors group-hover:text-primary dark:group-hover:text-foreground">
          {event.title}
        </h3>

        {event.summary ? (
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {event.summary}
          </p>
        ) : null}

        {href || relatedHref ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {href ? (
              isExternal ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground no-underline shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {primaryLabel}
                  <ArrowUpRight className="size-3.5" aria-hidden="true" />
                </a>
              ) : (
                <Link
                  href={href}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground no-underline shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {primaryLabel}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              )
            ) : null}
            {relatedHref ? (
              <Link
                href={relatedHref}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/70 px-3.5 py-1.5 text-xs font-medium text-heading no-underline transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                Related wiki post
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        ) : null}
      </article>
    </motion.li>
  );
}

export function EventsTimelineClient({
  initialEvents,
  liveCount,
  updatedAt,
}: EventsTimelineClientProps) {
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [query, setQuery] = useState("");

  const todayLabel = useMemo(() => formatTodayLabel(new Date()), []);
  const updatedLabel = useMemo(() => formatUpdatedLabel(updatedAt), [updatedAt]);

  const counts = useMemo(() => {
    const past = initialEvents.filter((event) => event.status === "past").length;
    return {
      all: initialEvents.length,
      upcoming: initialEvents.length - past,
      past,
    };
  }, [initialEvents]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return initialEvents.filter((event) => {
      if (filter === "upcoming" && event.status === "past") return false;
      if (filter === "past" && event.status !== "past") return false;
      if (!term) return true;
      const haystack = [
        event.title,
        event.summary,
        event.location,
        event.dateLabel,
        ...(event.tags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [initialEvents, filter, query]);

  const upcomingEvents = useMemo(
    () => filtered.filter((event) => event.status !== "past"),
    [filtered],
  );
  const pastEvents = useMemo(
    () => filtered.filter((event) => event.status === "past"),
    [filtered],
  );

  const isEmpty = upcomingEvents.length === 0 && pastEvents.length === 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto w-full min-w-0 max-w-[960px] overflow-x-hidden">
        <section
          aria-label="Events timeline overview"
          className="relative w-full max-w-full overflow-hidden rounded-2xl border border-primary/15 bg-linear-to-br from-[#fff8df] via-[#fffaf0] to-[#f8edd4] p-4 shadow-sm sm:p-8 dark:border-sage/25 dark:from-[#13231d] dark:via-[#10201a] dark:to-[#0d1915]"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-card/70 px-3 py-1 text-xs font-medium text-primary dark:border-sage/30 dark:text-foreground">
              <CalendarDays className="size-3.5" aria-hidden="true" />
              Valley of the Commons
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sage/35 bg-card/70 px-3 py-1 text-xs font-medium text-primary dark:border-sage/40 dark:text-foreground">
              <span className="relative flex size-2" aria-hidden="true">
                <span
                  className={cn(
                    "absolute inline-flex size-full rounded-full",
                    liveCount > 0
                      ? "bg-sage/60 motion-safe:animate-ping"
                      : "bg-muted-foreground/30",
                  )}
                />
                <span
                  className={cn(
                    "relative inline-flex size-2 rounded-full",
                    liveCount > 0 ? "bg-sage" : "bg-muted-foreground/60",
                  )}
                />
              </span>
              <Radio className="size-3.5" aria-hidden="true" />
              {liveCount > 0
                ? `Live feed · ${liveCount} live event${liveCount === 1 ? "" : "s"}`
                : "Live feed offline"}
            </span>
          </div>

          <h1 className="mt-4 font-serif-display text-2xl leading-tight break-words sm:text-4xl">
            Events Timeline
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
            Past and upcoming gatherings, workshops, and residencies across
            Valley of the Commons and Commons Hub in the Austrian Alps.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-3 py-1">
              <span className="font-semibold text-heading">{counts.upcoming}</span>
              upcoming &amp; happening
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-3 py-1">
              <span className="font-semibold text-heading">{counts.past}</span>
              past
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-3 py-1">
              <span className="font-semibold text-heading">{counts.all}</span>
              total
            </span>
            {updatedLabel ? (
              <span className="px-1">Updated {updatedLabel}</span>
            ) : null}
          </div>
        </section>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="tablist"
            aria-label="Filter timeline events"
            className="no-scrollbar flex max-w-full flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0"
          >
            {FILTERS.map((item) => {
              const active = filter === item.key;
              const count =
                item.key === "all"
                  ? counts.all
                  : item.key === "upcoming"
                    ? counts.upcoming
                    : counts.past;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(item.key)}
                  className={cn(
                    "inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:min-h-0",
                    active
                      ? "border-transparent bg-primary text-primary-foreground shadow-sm"
                      : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-heading",
                  )}
                >
                  {item.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
                      active
                        ? "bg-primary-foreground/20 text-primary-foreground dark:bg-primary-foreground/15"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search events or places"
              aria-label="Search events by title or location"
              className="h-10 w-full rounded-full border border-input bg-card pl-9 pr-4 text-sm text-foreground shadow-sm transition-colors placeholder:text-muted-foreground focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-ring/30"
            />
          </div>
        </div>

        {isEmpty ? (
          <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/60 px-6 py-12 text-center">
            <CalendarDays
              className="size-6 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="mt-3 font-serif-display text-lg text-heading">
              No events match your filters
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Try a different search term or switch back to All.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-heading transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              Show all events
            </button>
          </div>
        ) : (
          <div className="relative mt-6 min-w-0">
            <div
              className="pointer-events-none absolute bottom-4 left-4 top-4 w-px -translate-x-1/2 bg-linear-to-b from-primary/30 via-border to-terracotta/30"
              aria-hidden="true"
            />
            <ol className="space-y-5" aria-label="Timeline events">
              <AnimatePresence mode="popLayout">
                {upcomingEvents.map((event, index) => (
                  <EventCard key={event.id} event={event} index={index} />
                ))}

                {filter === "all" && pastEvents.length > 0 ? (
                  <motion.li
                    key="now-divider"
                    layout
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.25 }}
                    role="separator"
                    aria-label={`Now · Today (${todayLabel})`}
                    className="relative flex items-center gap-3 py-2 sm:gap-4"
                  >
                    <div className="relative z-10 flex w-8 shrink-0 justify-center">
                      <span className="flex size-4 items-center justify-center rounded-full border border-terracotta/50 bg-card shadow-sm">
                        <span className="size-1.5 rounded-full bg-terracotta motion-safe:animate-pulse" />
                      </span>
                    </div>
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-terracotta/30 bg-card px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-terracotta shadow-sm">
                        <Sparkles className="size-3" aria-hidden="true" />
                        Now · Today ({todayLabel})
                      </span>
                      <span
                        className="h-px min-w-4 flex-1 bg-linear-to-r from-terracotta/40 via-border to-transparent"
                        aria-hidden="true"
                      />
                    </div>
                  </motion.li>
                ) : null}

                {pastEvents.map((event, index) => (
                  <EventCard
                    key={event.id}
                    event={event}
                    index={index + upcomingEvents.length}
                  />
                ))}
              </AnimatePresence>
            </ol>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
