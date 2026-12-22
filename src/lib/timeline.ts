/**
 * Valley of the Commons events timeline.
 *
 * Aggregates three sources into one chronological timeline:
 *  - the live Belfry events feed (advisory; failures never break the timeline),
 *  - published wiki posts filed under an events / gatherings category,
 *  - curated past & upcoming Valley of the Commons milestones.
 *
 * Upcoming and currently-happening events are ordered soonest-first and come
 * before past events, which are ordered newest-first so the UI can place a
 * "Now / Today" divider between the two halves.
 */

import { getLiveBelfryEvents, type LiveBelfryEvent } from "./belfry-events";
import { listWikiPages, type WikiPage } from "./db";

export type TimelineEventStatus = "upcoming" | "happening" | "past";

export type TimelineEventSource = "live_feed" | "wiki_post" | "milestone";

export interface TimelineEvent {
  id: string;
  title: string;
  summary: string;
  startDate: string; // ISO date or YYYY-MM-DD
  endDate?: string | null;
  dateLabel: string; // e.g. "Jun 14 – Jul 12, 2027" or "May 18, 2026"
  location: string; // Space name or Valley location
  status: TimelineEventStatus;
  source: TimelineEventSource;
  href?: string | null; // external event URL or /wiki/<slug>
  external?: boolean;
  relatedPostSlug?: string | null;
  tags?: string[];
}

export interface TimelineResult {
  events: TimelineEvent[];
  liveCount: number;
  updatedAt: string;
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_RANGE_RE =
  /(\d{4}-\d{2}-\d{2})\s*(?:–|—|-|\bto\b|\buntil\b|\bthrough\b)\s*(\d{4}-\d{2}-\d{2})/i;
const ISO_DATE_RE = /\b(\d{4}-\d{2}-\d{2})\b/;
const MONTH_DAY_YEAR_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i;
const DAY_MONTH_YEAR_RE =
  /\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?,?\s+(\d{4})\b/i;
const EVENT_CATEGORY_RE = /\b(events?|gatherings?)\b/i;

const MONTH_NUMBERS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const DAY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const FULL_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const TITLE_STOP_WORDS = new Set([
  "the",
  "of",
  "and",
  "a",
  "an",
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "edition",
  "event",
  "events",
  "gathering",
  "gatherings",
  "week",
]);

interface MilestoneSeed {
  id: string;
  title: string;
  summary: string;
  startDate: string;
  endDate: string;
  location: string;
  href: string;
  relatedPostSlug?: string;
  tags: string[];
}

const EVENTS_PAGE_URL = "https://valleyofthecommons.com/events";

/**
 * Curated Valley of the Commons milestones so the timeline always has a rich
 * past and upcoming arc, even when the live feed is offline or sparse.
 */
const CURATED_MILESTONES: MilestoneSeed[] = [
  {
    id: "milestone-summer-2025-inaugural-residency",
    title: "Summer 2025 Inaugural Residency",
    summary:
      "The first Valley of the Commons residency at Commons Hub: a summer of shared meals, workshops, river swims, and alpine walks that set the rhythm for the gathering.",
    startDate: "2025-06-16",
    endDate: "2025-08-24",
    location: "Commons Hub, Austria",
    href: EVENTS_PAGE_URL,
    tags: ["inaugural", "residency"],
  },
  {
    id: "milestone-autumn-2025-alpine-harvest-tech-week",
    title: "Autumn 2025 Alpine Harvest & Convivial Tech Week",
    summary:
      "A harvest-season week pairing preserving, baking, and shared meals with open hardware, repair benches, and low-power community networking.",
    startDate: "2025-10-06",
    endDate: "2025-10-12",
    location: "Commons Hub, Austria",
    href: EVENTS_PAGE_URL,
    tags: ["harvest", "convivial-tech"],
  },
  {
    id: "milestone-spring-2026-open-commons-workshop",
    title: "Spring 2026 Open Commons Workshop",
    summary:
      "A spring workshop on shared stewardship: governance rituals, open documentation, and practical commoning for people running community spaces.",
    startDate: "2026-04-13",
    endDate: "2026-04-19",
    location: "Commons Hub, Austria",
    href: EVENTS_PAGE_URL,
    tags: ["workshop", "commoning"],
  },
  {
    id: "milestone-autumn-2026-valley-gathering",
    title: "Autumn 2026 Valley Gathering",
    summary:
      "A late-summer gathering of hosts, stewards, and friends of the valley to close the season, share notes, and plan the next edition.",
    startDate: "2026-09-14",
    endDate: "2026-09-27",
    location: "Commons Hub, Austria",
    href: EVENTS_PAGE_URL,
    tags: ["gathering", "stewards"],
  },
  {
    id: "milestone-summer-2027-valley-edition",
    title: "Summer 2027 Valley of the Commons Edition",
    summary:
      "The Second Edition: nine weeks and nine worlds at Commons Hub, from Commoning and Convivial Tech to More-than-Human and Solidarity Economies.",
    startDate: "2027-07-04",
    endDate: "2027-09-05",
    location: "Commons Hub, Austria",
    href: EVENTS_PAGE_URL,
    relatedPostSlug: "welcome-to-valley-of-the-commons",
    tags: ["second-edition", "residency"],
  },
];

function cleanText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function excerpt(text: string, maxChars: number): string {
  const clean = cleanText(text);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`;
}

function markdownToExcerpt(markdown: string, maxChars: number): string {
  const plain = (markdown ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~\-[\]()!]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return excerpt(plain, maxChars);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Parses an ISO instant or YYYY-MM-DD date. Date-only values are treated as
 * UTC, with an optional end-of-day expansion so inclusive end dates work.
 */
export function parseTimelineDate(
  value: string | null | undefined,
  endOfDay = false,
): number | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (DATE_ONLY_RE.test(raw)) {
    const ms = Date.parse(
      `${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`,
    );
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function isSameUtcDay(a: number, b: number): boolean {
  const dateA = new Date(a);
  const dateB = new Date(b);
  return (
    dateA.getUTCFullYear() === dateB.getUTCFullYear() &&
    dateA.getUTCMonth() === dateB.getUTCMonth() &&
    dateA.getUTCDate() === dateB.getUTCDate()
  );
}

/** Formats an event date or range for the editorial date badge. */
export function formatTimelineDateLabel(
  startDate: string,
  endDate?: string | null,
): string {
  const startMs = parseTimelineDate(startDate, false);
  if (startMs === null) return "Dates to be announced";
  const endMs = endDate ? parseTimelineDate(endDate, true) : null;
  if (endMs === null || isSameUtcDay(startMs, endMs)) {
    return FULL_DATE_FORMATTER.format(new Date(startMs));
  }
  const start = new Date(startMs);
  const end = new Date(endMs);
  if (start.getUTCFullYear() === end.getUTCFullYear()) {
    return `${DAY_FORMATTER.format(start)} – ${FULL_DATE_FORMATTER.format(end)}`;
  }
  return `${FULL_DATE_FORMATTER.format(start)} – ${FULL_DATE_FORMATTER.format(end)}`;
}

/** Classifies an event relative to `now` (happening when start <= now <= end). */
export function classifyTimelineStatus(
  startDate: string,
  endDate: string | null | undefined,
  nowMs: number,
): TimelineEventStatus {
  const startMs = parseTimelineDate(startDate, false);
  if (startMs === null) return "upcoming";
  const endMs =
    parseTimelineDate(endDate ?? null, true) ??
    (DATE_ONLY_RE.test(startDate.trim())
      ? parseTimelineDate(startDate, true)
      : startMs) ??
    startMs;
  if (nowMs < startMs) return "upcoming";
  if (nowMs > endMs) return "past";
  return "happening";
}

function liveEventToTimeline(
  event: LiveBelfryEvent,
  nowMs: number,
): TimelineEvent {
  const startDate = cleanText(event.start);
  const endDate = cleanText(event.end) || null;
  const location =
    cleanText(event.location) || (event.online ? "Online" : "Valley of the Commons");
  const href = cleanText(event.url) || cleanText(event.website) || null;
  const summarySource =
    event.description || event.ticketsSummary || "";
  return {
    id: `live-${event.id}`,
    title: event.title || "Untitled event",
    summary: excerpt(summarySource, 220),
    startDate,
    endDate,
    dateLabel: formatTimelineDateLabel(startDate, endDate),
    location,
    status: classifyTimelineStatus(startDate, endDate, nowMs),
    source: "live_feed",
    href,
    external: href ? /^https?:\/\//i.test(href) : false,
    relatedPostSlug: null,
    tags: event.hosts.length > 0 ? [...event.hosts] : undefined,
  };
}

function isEventCategoryValue(value: string | null | undefined): boolean {
  if (!value) return false;
  return EVENT_CATEGORY_RE.test(value);
}

function isEventWikiPage(page: WikiPage): boolean {
  return (
    isEventCategoryValue(page.category) ||
    isEventCategoryValue(page.categoryId ?? null)
  );
}

function normalizeLooseDate(
  year: string,
  month: number,
  day: string,
): string | null {
  const dayNumber = Number(day);
  const yearNumber = Number(year);
  if (
    !Number.isFinite(yearNumber) ||
    !Number.isFinite(dayNumber) ||
    month < 1 ||
    month > 12 ||
    dayNumber < 1 ||
    dayNumber > 31
  ) {
    return null;
  }
  const iso = `${year}-${pad2(month)}-${pad2(dayNumber)}`;
  return parseTimelineDate(iso) !== null ? iso : null;
}

function extractWikiEventDates(page: WikiPage): {
  startDate: string;
  endDate: string | null;
} {
  const text = `${page.title}\n${page.summary}\n${page.markdownBody}`;

  const range = ISO_RANGE_RE.exec(text);
  if (range) {
    const first = range[1];
    const second = range[2];
    const firstMs = parseTimelineDate(first, false);
    const secondMs = parseTimelineDate(second, false);
    if (firstMs !== null && secondMs !== null) {
      return firstMs <= secondMs
        ? { startDate: first, endDate: second }
        : { startDate: second, endDate: first };
    }
  }

  const iso = ISO_DATE_RE.exec(text);
  if (iso) {
    return { startDate: iso[1], endDate: null };
  }

  const monthDayYear = MONTH_DAY_YEAR_RE.exec(text);
  if (monthDayYear) {
    const month = MONTH_NUMBERS[monthDayYear[1].toLowerCase()];
    if (month) {
      const date = normalizeLooseDate(monthDayYear[3], month, monthDayYear[2]);
      if (date) return { startDate: date, endDate: null };
    }
  }

  const dayMonthYear = DAY_MONTH_YEAR_RE.exec(text);
  if (dayMonthYear) {
    const month = MONTH_NUMBERS[dayMonthYear[2].toLowerCase()];
    if (month) {
      const date = normalizeLooseDate(dayMonthYear[3], month, dayMonthYear[1]);
      if (date) return { startDate: date, endDate: null };
    }
  }

  const fallback = (page.createdAt || page.updatedAt || "").slice(0, 10);
  if (DATE_ONLY_RE.test(fallback) && parseTimelineDate(fallback) !== null) {
    return { startDate: fallback, endDate: null };
  }
  return { startDate: "", endDate: null };
}

function wikiPageToTimeline(page: WikiPage, nowMs: number): TimelineEvent {
  const { startDate, endDate } = extractWikiEventDates(page);
  const summary =
    cleanText(page.summary) || markdownToExcerpt(page.markdownBody, 220);
  const location =
    page.locationMode === "outdoor"
      ? "Alpine Valley · Commons Hub"
      : "Commons Hub, Austria";
  return {
    id: `wiki-${page.slug}`,
    title: page.title,
    summary: excerpt(summary, 220),
    startDate,
    endDate,
    dateLabel: formatTimelineDateLabel(startDate, endDate),
    location,
    status: classifyTimelineStatus(startDate, endDate, nowMs),
    source: "wiki_post",
    href: `/wiki/${page.slug}`,
    external: false,
    relatedPostSlug: page.slug,
    tags: undefined,
  };
}

function milestoneToTimeline(
  milestone: MilestoneSeed,
  nowMs: number,
): TimelineEvent {
  return {
    id: milestone.id,
    title: milestone.title,
    summary: milestone.summary,
    startDate: milestone.startDate,
    endDate: milestone.endDate,
    dateLabel: formatTimelineDateLabel(milestone.startDate, milestone.endDate),
    location: milestone.location,
    status: classifyTimelineStatus(
      milestone.startDate,
      milestone.endDate,
      nowMs,
    ),
    source: "milestone",
    href: milestone.href,
    external: true,
    relatedPostSlug: milestone.relatedPostSlug ?? null,
    tags: [...milestone.tags],
  };
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function titleTokens(title: string): Set<string> {
  const tokens = new Set<string>();
  for (const word of normalizeTitle(title).split(" ")) {
    if (!word || TITLE_STOP_WORDS.has(word)) continue;
    tokens.add(word);
  }
  return tokens;
}

function titleSimilarity(a: string, b: string): number {
  const tokensA = titleTokens(a);
  const tokensB = titleTokens(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection += 1;
  }
  const minSize = Math.min(tokensA.size, tokensB.size);
  const union = tokensA.size + tokensB.size - intersection;
  return Math.max(intersection / minSize, intersection / union);
}

function dateRangesOverlap(a: TimelineEvent, b: TimelineEvent): boolean {
  const aStart = parseTimelineDate(a.startDate, false);
  const bStart = parseTimelineDate(b.startDate, false);
  if (aStart === null || bStart === null) return false;
  const aEnd =
    parseTimelineDate(a.endDate ?? null, true) ??
    parseTimelineDate(a.startDate, true) ??
    aStart;
  const bEnd =
    parseTimelineDate(b.endDate ?? null, true) ??
    parseTimelineDate(b.startDate, true) ??
    bStart;
  return aStart <= bEnd && bStart <= aEnd;
}

function isDuplicateEvent(candidate: TimelineEvent, existing: TimelineEvent): boolean {
  const candidateTitle = normalizeTitle(candidate.title);
  const existingTitle = normalizeTitle(existing.title);
  if (!candidateTitle || !existingTitle) return false;
  if (candidateTitle === existingTitle) return true;
  return titleSimilarity(candidate.title, existing.title) >= 0.75 &&
    dateRangesOverlap(candidate, existing);
}

/** Folds useful metadata from a duplicate into the surviving event. */
function enrichEvent(existing: TimelineEvent, candidate: TimelineEvent): void {
  if (candidate.relatedPostSlug) {
    const existingIsWiki = existing.source === "wiki_post";
    if (
      !existing.relatedPostSlug ||
      (candidate.source === "milestone" && !existingIsWiki)
    ) {
      existing.relatedPostSlug = candidate.relatedPostSlug;
    }
  }
  if (!existing.summary && candidate.summary) {
    existing.summary = candidate.summary;
  }
  if (candidate.tags && candidate.tags.length > 0) {
    existing.tags = Array.from(new Set([...(existing.tags ?? []), ...candidate.tags]));
  }
}

function statusRank(status: TimelineEventStatus): number {
  if (status === "happening") return 0;
  if (status === "upcoming") return 1;
  return 2;
}

/**
 * Happening first, then upcoming soonest-first, then past newest-first.
 * Undated events sort to the end of their status group.
 */
export function sortTimelineEvents(events: TimelineEvent[]): TimelineEvent[] {
  return [...events].sort((a, b) => {
    const statusDiff = statusRank(a.status) - statusRank(b.status);
    if (statusDiff !== 0) return statusDiff;

    const aStart = parseTimelineDate(a.startDate, false);
    const bStart = parseTimelineDate(b.startDate, false);
    if (aStart === null && bStart === null) {
      return a.title.localeCompare(b.title);
    }
    if (aStart === null) return 1;
    if (bStart === null) return -1;

    if (a.status === "past") {
      const diff = bStart - aStart;
      return diff !== 0 ? diff : a.title.localeCompare(b.title);
    }
    const diff = aStart - bStart;
    return diff !== 0 ? diff : a.title.localeCompare(b.title);
  });
}

/**
 * Builds the unified events timeline from the live feed, event wiki posts,
 * and curated milestones. Never throws when upstream sources are unavailable.
 */
export async function getTimelineEvents(
  now: Date = new Date(),
): Promise<TimelineResult> {
  const nowMs = now.getTime();
  const accepted: TimelineEvent[] = [];

  let liveEvents: LiveBelfryEvent[] = [];
  try {
    const fetched = await getLiveBelfryEvents();
    liveEvents = Array.isArray(fetched) ? fetched : [];
  } catch {
    liveEvents = [];
  }

  const seenLiveIds = new Set<string>();
  for (const live of liveEvents) {
    if (!live || typeof live !== "object") continue;
    const id = live.id || live.title;
    if (!id || seenLiveIds.has(id)) continue;
    seenLiveIds.add(id);
    accepted.push(liveEventToTimeline(live, nowMs));
  }

  try {
    const pages = listWikiPages({ status: "published" });
    for (const page of pages) {
      if (!isEventWikiPage(page)) continue;
      const candidate = wikiPageToTimeline(page, nowMs);
      if (!candidate.title.trim()) continue;
      const duplicate = accepted.find((event) => isDuplicateEvent(candidate, event));
      if (duplicate) {
        enrichEvent(duplicate, candidate);
        continue;
      }
      accepted.push(candidate);
    }
  } catch {
    // SQLite unavailable — curated milestones and live events still render.
  }

  for (const milestone of CURATED_MILESTONES) {
    const candidate = milestoneToTimeline(milestone, nowMs);
    const duplicate = accepted.find((event) => isDuplicateEvent(candidate, event));
    if (duplicate) {
      enrichEvent(duplicate, candidate);
      continue;
    }
    accepted.push(candidate);
  }

  const events = sortTimelineEvents(accepted);
  return {
    events,
    liveCount: events.filter((event) => event.source === "live_feed").length,
    updatedAt: now.toISOString(),
  };
}
