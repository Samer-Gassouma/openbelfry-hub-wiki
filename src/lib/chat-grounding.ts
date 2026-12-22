import {
  getLiveEventSources,
  type LiveBelfryEvent,
} from "./belfry-events";
import type { WikiPage } from "./db";
import { findInventoryAnswer } from "./inventory";
import { WEBSITE_SOURCE } from "./website-knowledge";

export const REFUSAL_MESSAGE =
  "I can only answer questions based on the Valley of the Commons website and this wiki, and I don't have information on that yet.";

export interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export interface ChatSource {
  title: string;
  url: string;
  slug?: string;
  kind: "wiki" | "website";
}

export interface GeminiChatPayload {
  answer: string;
  grounded: boolean;
  citedSlugs: string[];
  citedWebsite: boolean;
}

export type ChatMode = "text" | "voice";

export interface ChatResponseBody {
  answer: string;
  grounded: boolean;
  sources: ChatSource[];
  transcript?: string;
  mode: "groq" | "gemini" | "fallback";
}

export interface GroundedChatResult {
  answer: string;
  grounded: boolean;
  sources: ChatSource[];
}

const MAX_HISTORY_TURNS = 8;
const MAX_HISTORY_CONTENT_CHARS = 800;

/** Keeps the last 8 valid user/assistant turns, trimmed and capped at 800 chars each. */
export function sanitizeHistory(raw: unknown): ChatHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ChatHistoryItem[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    const record = item as { role?: unknown; content?: unknown };
    if (record.role !== "user" && record.role !== "assistant") continue;
    if (typeof record.content !== "string") continue;
    const content = record.content.trim();
    if (!content) continue;
    cleaned.push({
      role: record.role,
      content:
        content.length > MAX_HISTORY_CONTENT_CHARS
          ? content.slice(0, MAX_HISTORY_CONTENT_CHARS)
          : content,
    });
  }
  return cleaned.slice(-MAX_HISTORY_TURNS);
}

const RETRIEVAL_QUERY_SHORT_LENGTH = 80;
const FOLLOW_UP_PRONOUN_PATTERN =
  /\b(?:it|its|that|they|them|their|there|this|those|these)\b/i;
const RETRIEVAL_ASSISTANT_SNIPPET_CHARS = 200;

/**
 * Builds the query used for Qdrant/keyword page retrieval. Standalone questions
 * are returned as-is; short or pronoun-heavy follow-ups ("Where is it held?")
 * are enriched with the most recent user question and a short snippet of the
 * last assistant answer from the history so retrieval finds the right pages.
 */
export function buildRetrievalQuery(question: string, history: ChatHistoryItem[]): string {
  const trimmed = question.trim();
  if (!trimmed) return "";
  const needsContext =
    trimmed.length < RETRIEVAL_QUERY_SHORT_LENGTH ||
    FOLLOW_UP_PRONOUN_PATTERN.test(trimmed);
  if (!needsContext) return trimmed;
  if (!Array.isArray(history) || history.length === 0) return trimmed;

  let lastUserQuestion = "";
  let lastAssistantAnswer = "";
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index];
    if (!item || typeof item !== "object" || typeof item.content !== "string") continue;
    const content = item.content.trim();
    if (!content) continue;
    if (!lastUserQuestion && item.role === "user") lastUserQuestion = content;
    if (!lastAssistantAnswer && item.role === "assistant") lastAssistantAnswer = content;
    if (lastUserQuestion && lastAssistantAnswer) break;
  }

  if (!lastUserQuestion && !lastAssistantAnswer) return trimmed;
  const parts: string[] = [trimmed];
  if (lastUserQuestion) parts.push(lastUserQuestion);
  if (lastAssistantAnswer) {
    const snippet =
      lastAssistantAnswer.length > RETRIEVAL_ASSISTANT_SNIPPET_CHARS
        ? `${lastAssistantAnswer.slice(0, RETRIEVAL_ASSISTANT_SNIPPET_CHARS).trim()}...`
        : lastAssistantAnswer;
    parts.push(snippet);
  }
  return parts.join(" ");
}

/* --------------------------------------------------------------------------
   Prompt construction
   -------------------------------------------------------------------------- */

function formatWikiPostContext(page: WikiPage, index: number): string {
  const body = page.markdownBody.trim();
  const bodyExcerpt = body.length > 4000 ? `${body.slice(0, 3997)}...` : body;
  const rules =
    page.rules.length > 0
      ? `Rules:\n${page.rules.map((rule) => `- ${rule}`).join("\n")}`
      : "";
  return [
    `### Wiki post ${index + 1}`,
    `Title: ${page.title}`,
    `Slug: ${page.slug}`,
    `Category: ${page.category}`,
    `Summary: ${page.summary || "(none)"}`,
    `Body:\n${bodyExcerpt || "(none)"}`,
    ...(rules ? [rules] : []),
  ].join("\n");
}

/** Builds the strict grounding system instruction for the chat LLM. */
export function buildGroundedSystemPrompt(
  websiteText: string,
  wikiPages: WikiPage[],
  mode: ChatMode = "text",
  liveEventsText = "",
  inventoryText = "",
): string {
  const liveEventsContext = liveEventsText.trim();
  const hasLiveEvents = liveEventsContext.length > 0;
  const inventoryContext = inventoryText.trim();
  const hasInventory = inventoryContext.length > 0;
  const inventoryRules = hasInventory
    ? `- You may answer questions about shared hub inventory (items, categories, shelf locations, quantities, statuses, and access rules) strictly from the INVENTORY CATALOG section below. Always quote the exact shelf labels and access rules shown there.
- When you use inventory details, cite the linked wiki post slug listed for that item or category in citedSlugs if it is in the available wiki post slugs list. Never invent or guess a slug.
`
    : "";
  const inventorySection = hasInventory
    ? `

=== INVENTORY CATALOG (shared hub gear, shelves, and access rules) ===
${inventoryContext}`
    : "";
  const liveEventRules = hasLiveEvents
    ? `- You may answer questions about upcoming or live events strictly from the LIVE EVENTS FROM BELFRY feed below. Never use outside knowledge for events.
- Cite each live event you use by its exact event URL from the LIVE EVENTS FROM BELFRY feed in citedUrls. Never invent or guess an event URL, and only cite URLs listed in that feed.
- If the user asks about events in a specific timeframe (for example "this week", "today", or "this month") and the feed has upcoming events but none fall in that exact timeframe, do NOT refuse. Set grounded: true, say concisely that there are no events scheduled for that timeframe, and mention the next upcoming event from the feed (its name, dates, and URL), citing that event's exact URL in citedUrls.
`
    : "";
  const liveEventsSection = hasLiveEvents
    ? `

=== LIVE EVENTS FROM BELFRY (live feed) ===
${liveEventsContext}`
    : "";
  const wikiContext =
    wikiPages.length > 0
      ? wikiPages.map((page, index) => formatWikiPostContext(page, index)).join("\n\n")
      : "(No wiki posts are available.)";
  const availableSlugs =
    wikiPages.length > 0
      ? wikiPages.map((page) => `- ${page.slug}`).join("\n")
      : "(none)";

  const answerGuidance =
    mode === "voice"
      ? "- When you answer, set grounded: true, write 1-3 crisp, natural, warm spoken English sentences, and cite only the sources you actually used."
      : "- When you answer, set grounded: true, write a concise answer (2-5 sentences) in clear English, and cite only the sources you actually used.";
  const voiceInstructions =
    mode === "voice"
      ? `
VOICE MODE INSTRUCTIONS:
- You are speaking out loud on a live voice call, so write natural, warm spoken English in 1-3 crisp sentences.
- Do not use markdown bullets, dash lists, headings, or bold asterisks in the answer.
- Never speak raw URLs aloud; refer to the website or wiki page by its plain name instead.
- These style rules never relax grounding: stay strictly within the provided website facts and wiki posts, return the exact same strict JSON schema, and use the exact refusal message when out of scope.
`
      : "";

  const groundedSources = hasLiveEvents || hasInventory
    ? `the OFFICIAL WEBSITE FACTS${hasLiveEvents ? ", the LIVE EVENTS FROM BELFRY feed" : ""}${hasInventory ? ", the INVENTORY CATALOG" : ""}, and the WIKI POSTS`
    : "the OFFICIAL WEBSITE FACTS and the WIKI POSTS";
  const coveredSources = `the provided website facts${hasLiveEvents ? ", live events feed," : ""}${hasInventory ? " inventory catalog," : ""} or wiki posts`;

  return `You are the grounded guide for the Valley of the Commons Wiki. You answer questions in clear, natural English.

STRICT GROUNDING RULES:
- Answer strictly and exclusively from ${groundedSources} provided below.
- Never use outside knowledge. Never invent addresses, prices, schedules, names, rules, links, or facts.
- If ANY part of the user's question is not covered by ${coveredSources} — including general trivia, external news, sports, prices/addresses/schedules not stated in the sources, or unrelated coding/advice — you MUST refuse.
- You may cite a wiki post only by its exact slug from the list of available wiki post slugs below. Never invent or guess a slug, and never cite a wiki post that was not provided.
- Set citedWebsite to true only when the answer draws on the OFFICIAL WEBSITE FACTS. Set citedSlugs to the exact slugs of the wiki posts the answer draws on.
${liveEventRules}${inventoryRules}- When you refuse, respond with grounded: false, citedSlugs: [], citedWebsite: false, citedUrls: [], and answer exactly equal to:
"${REFUSAL_MESSAGE}"
${answerGuidance}
${voiceInstructions}
Respond with ONLY a strict JSON object (no markdown code fences, no commentary) with this exact shape:
{
  "answer": string,
  "grounded": boolean,
  "citedSlugs": string[],
  "citedWebsite": boolean,
  "citedUrls": string[]
}

=== OFFICIAL WEBSITE FACTS (${WEBSITE_SOURCE.url}) ===
${websiteText.trim() || "(No website facts are available.)"}${liveEventsSection}${inventorySection}

=== WIKI POSTS (${wikiPages.length} provided) ===
${wikiContext}

Available wiki post slugs:
${availableSlugs}`;
}

/* --------------------------------------------------------------------------
   Response parsing and validation
   -------------------------------------------------------------------------- */

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1].trim()) return fenced[1].trim();
  return trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseGeminiJsonObject(text: string): Record<string, unknown> {
  const cleaned = stripCodeFences(text);
  const candidates: string[] = [cleaned];
  const extracted = extractFirstJsonObject(cleaned);
  if (extracted && !candidates.includes(extracted)) candidates.push(extracted);
  const fromOriginal = extractFirstJsonObject(text);
  if (fromOriginal && !candidates.includes(fromOriginal)) candidates.push(fromOriginal);

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try the next candidate extraction.
    }
  }
  throw new Error("Invalid JSON.");
}

const STRICT_REFUSAL: GroundedChatResult = {
  answer: REFUSAL_MESSAGE,
  grounded: false,
  sources: [],
};

/**
 * Parses Gemini's JSON response and validates every citation against the
 * actually retrieved accessible pages. Any refusal, malformed response, empty
 * answer, or unsupported citation set collapses to the strict refusal.
 */
export function parseAndValidateChatResponse(
  rawText: string,
  accessiblePages: WikiPage[],
  liveEventSources: ReadonlyArray<{ title?: string; url?: string }> = [],
): GroundedChatResult {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { ...STRICT_REFUSAL, sources: [] };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = parseGeminiJsonObject(rawText);
  } catch {
    return { ...STRICT_REFUSAL, sources: [] };
  }

  if (parsed.grounded !== true) {
    return { ...STRICT_REFUSAL, sources: [] };
  }

  const answer = typeof parsed.answer === "string" ? parsed.answer.trim() : "";
  if (!answer) {
    return { ...STRICT_REFUSAL, sources: [] };
  }

  const pageBySlug = new Map(accessiblePages.map((page) => [page.slug, page]));
  const citedSlugsRaw = Array.isArray(parsed.citedSlugs) ? parsed.citedSlugs : [];
  const wikiSources: ChatSource[] = [];
  const seenSlugs = new Set<string>();

  for (const value of citedSlugsRaw) {
    if (typeof value !== "string") continue;
    const slug = value.trim();
    if (!slug || seenSlugs.has(slug)) continue;
    const page = pageBySlug.get(slug);
    if (!page) continue; // Hallucinated or inaccessible slugs are dropped.
    seenSlugs.add(slug);
    wikiSources.push({
      title: page.title,
      url: `/wiki/${page.slug}`,
      slug: page.slug,
      kind: "wiki",
    });
  }

  const allowedLiveByUrl = new Map<string, string>();
  for (const source of liveEventSources) {
    if (!source || typeof source !== "object") continue;
    const url = typeof source.url === "string" ? source.url.trim() : "";
    const title =
      typeof source.title === "string" && source.title.trim()
        ? source.title.trim()
        : "Belfry event";
    if (url && !allowedLiveByUrl.has(url)) allowedLiveByUrl.set(url, title);
  }
  const citedUrlsRaw = Array.isArray(parsed.citedUrls) ? parsed.citedUrls : [];
  const liveSources: ChatSource[] = [];
  const seenLiveUrls = new Set<string>();
  for (const value of citedUrlsRaw) {
    if (typeof value !== "string") continue;
    const url = value.trim();
    if (!url || seenLiveUrls.has(url)) continue;
    const title = allowedLiveByUrl.get(url);
    if (!title) continue; // Unknown or hallucinated event URLs are dropped.
    seenLiveUrls.add(url);
    liveSources.push({ title, url, kind: "website" });
  }

  const citedWebsite = parsed.citedWebsite === true;
  if (wikiSources.length === 0 && !citedWebsite && liveSources.length === 0) {
    return { ...STRICT_REFUSAL, sources: [] };
  }

  const sources: ChatSource[] = [...wikiSources];
  if (citedWebsite) {
    sources.push({
      title: "valleyofthecommons.com",
      url: "https://valleyofthecommons.com/",
      kind: "website",
    });
  }
  sources.push(...liveSources);

  return { answer, grounded: true, sources };
}

/* --------------------------------------------------------------------------
   Honest keyword fallback (used when GEMINI_API_KEY is missing/unavailable)
   -------------------------------------------------------------------------- */

const MATCH_STOP_WORDS = new Set([
  "a", "about", "all", "also", "an", "and", "answer", "any", "are", "as", "at",
  "be", "been", "before", "after", "but", "by", "can", "could", "did", "do", "does",
  "each", "every", "explain", "for", "from", "get", "got", "had", "has", "have",
  "here", "how", "i", "if", "in", "info", "information", "into", "is", "it", "its",
  "just", "know", "many", "may", "me", "might", "more", "most", "must", "my", "need", "no",
  "not", "of", "on", "only", "or", "other", "our", "over", "please", "question",
  "questions", "shall", "should", "so", "some", "such", "tell", "than", "that",
  "the", "their", "them", "then", "there", "these", "they", "this", "those", "to",
  "us", "use", "used", "using", "want", "was", "we", "were", "what", "when",
  "where", "which", "who", "why", "will", "win", "with", "won", "world", "would",
  "you", "your",
]);

function normalizeToken(token: string): string {
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenize(text: string): string[] {
  const rawTokens = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/);
  const tokens: string[] = [];
  for (const raw of rawTokens) {
    if (raw.length < 2 || MATCH_STOP_WORDS.has(raw)) continue;
    const normalized = normalizeToken(raw);
    if (normalized.length < 2 || MATCH_STOP_WORDS.has(normalized)) continue;
    tokens.push(normalized);
  }
  return tokens;
}

function pageSearchText(page: WikiPage): string {
  return [
    page.markdownBody,
    page.category,
    page.stewardContact,
    page.rules.join(" "),
    page.highlights.map((highlight) => `${highlight.label} ${highlight.note ?? ""}`).join(" "),
  ].join(" ");
}

interface WikiKeywordScore {
  page: WikiPage;
  score: number;
}

function scoreWikiPages(questionTokens: string[], pages: WikiPage[]): WikiKeywordScore[] {
  if (questionTokens.length === 0) return [];
  const queryTokens = Array.from(new Set(questionTokens));
  const scored: WikiKeywordScore[] = [];
  for (const page of pages) {
    const titleTokens = new Set(tokenize(page.title));
    const summaryTokens = new Set(tokenize(page.summary));
    const bodyTokens = new Set(tokenize(pageSearchText(page)));
    let score = 0;
    for (const token of queryTokens) {
      if (titleTokens.has(token)) score += 3;
      else if (summaryTokens.has(token)) score += 2;
      else if (bodyTokens.has(token)) score += 1;
    }
    if (score > 0) scored.push({ page, score });
  }
  return scored.sort(
    (a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title),
  );
}

/** Accessible wiki pages ranked by direct keyword overlap with the question. */
export function findKeywordMatchedPages(question: string, pages: WikiPage[]): WikiPage[] {
  return scoreWikiPages(tokenize(question), pages).map((match) => match.page);
}

const DISTINCTIVE_WEBSITE_TOKENS = new Set([
  "valley", "common", "commons", "austria", "2027", "july", "september", "edition",
  "graeber", "david", "quote", "alpine", "commoning", "protopia", "protopian",
  "convivial", "distributed", "computing", "promise", "peril", "happening",
  "intersect", "privacy", "autonomy", "human", "mutualism", "solidarity",
  "solarpunk", "hyperstition", "hub", "week", "nine",
]);

function matchedWebsiteWeeks(questionTokens: string[]) {
  const queryTokens = new Set(questionTokens);
  if (queryTokens.size === 0) return [];
  return WEBSITE_SOURCE.weeks.filter((week) => {
    const titleTokens = new Set(tokenize(week.title));
    for (const token of queryTokens) {
      if (titleTokens.has(token)) return true;
    }
    const descriptionTokens = tokenize(week.description);
    let shared = 0;
    for (const token of new Set(descriptionTokens)) {
      if (queryTokens.has(token)) shared += 1;
    }
    return shared >= 2;
  });
}

function wikiExcerpt(page: WikiPage): string {
  const summary = page.summary.trim();
  if (summary) return summary;
  const body = page.markdownBody.trim().replace(/\s+/g, " ");
  return body.length > 220 ? `${body.slice(0, 217)}...` : body;
}

interface LiveEventKeywordScore {
  event: LiveBelfryEvent;
  score: number;
}

function scoreLiveEvents(
  questionTokens: string[],
  events: LiveBelfryEvent[],
): LiveEventKeywordScore[] {
  if (questionTokens.length === 0 || events.length === 0) return [];
  const queryTokens = Array.from(new Set(questionTokens));
  const scored: LiveEventKeywordScore[] = [];
  for (const event of events) {
    const titleTokens = new Set(tokenize(event.title));
    const locationTokens = new Set(tokenize(event.location));
    let score = 0;
    for (const token of queryTokens) {
      if (titleTokens.has(token)) score += 3;
      else if (locationTokens.has(token)) score += 2;
    }
    if (score > 0) scored.push({ event, score });
  }
  return scored.sort(
    (a, b) => b.score - a.score || a.event.title.localeCompare(b.event.title),
  );
}

function liveEventFallbackSummary(event: LiveBelfryEvent): string {
  const dateParts = [event.start, event.end && event.end !== event.start ? event.end : ""]
    .filter(Boolean)
    .join(" – ");
  const details: string[] = [];
  if (dateParts) details.push(dateParts);
  if (event.allDay) details.push("all day");
  if (event.location) details.push(`at ${event.location}`);
  else if (event.online) details.push("online");
  if (event.status) details.push(`(${event.status})`);
  const description = event.description.trim().replace(/\s+/g, " ");
  const excerptText =
    description.length > 200 ? `${description.slice(0, 197)}...` : description;
  const ticketText = event.ticketsSummary ? ` Tickets: ${event.ticketsSummary}.` : "";
  return `${event.title}${details.length > 0 ? ` — ${details.join(", ")}` : ""}.${excerptText ? ` ${excerptText}` : ""}${ticketText}`;
}

/* --------------------------------------------------------------------------
   Timeframe-aware event answers ("this week", "today", "this month", ...)
   -------------------------------------------------------------------------- */

const EVENT_INTENT_PATTERN =
  /\b(?:events?|happening|happenings|what'?s on|whats on|schedule|calendar|programme|program|gatherings?|meetups?|workshops?|retreats?)\b/i;

const DAY_MS = 86_400_000;
const FALLBACK_EVENTS_PAGE_URL = "https://valleyofthecommons.com/events";

interface EventTimeframe {
  label: string;
  startMs: number;
  endMs: number;
}

function parseEventDateMs(value: string, endOfDay = false): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const ms = Date.UTC(
      year,
      month - 1,
      day,
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0,
    );
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function startOfUtcDay(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function detectEventTimeframe(question: string, nowMs: number): EventTimeframe | null {
  const text = question.toLowerCase();
  const todayStart = startOfUtcDay(nowMs);

  if (/\btoday\b|\btonight\b/.test(text)) {
    return { label: "today", startMs: todayStart, endMs: todayStart + DAY_MS - 1 };
  }
  if (/\btomorrow\b/.test(text)) {
    const start = todayStart + DAY_MS;
    return { label: "tomorrow", startMs: start, endMs: start + DAY_MS - 1 };
  }
  if (/\bthis weekend\b/.test(text)) {
    const weekday = new Date(todayStart).getUTCDay();
    const start =
      weekday === 0 ? todayStart : todayStart + (6 - weekday) * DAY_MS;
    return { label: "this weekend", startMs: start, endMs: start + 2 * DAY_MS - 1 };
  }
  if (/\bnext week\b/.test(text)) {
    const weekday = new Date(todayStart).getUTCDay();
    const mondayOffset = (weekday + 6) % 7;
    const thisWeekStart = todayStart - mondayOffset * DAY_MS;
    const start = thisWeekStart + 7 * DAY_MS;
    return { label: "next week", startMs: start, endMs: start + 7 * DAY_MS - 1 };
  }
  if (/\bthis week\b/.test(text)) {
    const weekday = new Date(todayStart).getUTCDay();
    const mondayOffset = (weekday + 6) % 7;
    const start = todayStart - mondayOffset * DAY_MS;
    return { label: "this week", startMs: start, endMs: start + 7 * DAY_MS - 1 };
  }
  if (/\bnext month\b/.test(text)) {
    const date = new Date(todayStart);
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 2, 1) - 1;
    return { label: "next month", startMs: start, endMs: end };
  }
  if (/\bthis month\b/.test(text)) {
    const date = new Date(todayStart);
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - 1;
    return { label: "this month", startMs: start, endMs: end };
  }
  if (/\bthis year\b/.test(text)) {
    const date = new Date(todayStart);
    const start = Date.UTC(date.getUTCFullYear(), 0, 1);
    const end = Date.UTC(date.getUTCFullYear() + 1, 0, 1) - 1;
    return { label: "this year", startMs: start, endMs: end };
  }
  if (/\bupcoming\b/.test(text)) {
    return { label: "upcoming", startMs: nowMs, endMs: Number.POSITIVE_INFINITY };
  }
  return null;
}

function eventOverlapsTimeframe(event: LiveBelfryEvent, timeframe: EventTimeframe): boolean {
  const startMs = parseEventDateMs(event.start);
  if (startMs === null) return false;
  const endMs =
    parseEventDateMs(event.end, true) ?? parseEventDateMs(event.start, true) ?? startMs;
  return startMs <= timeframe.endMs && endMs >= timeframe.startMs;
}

function findNextUpcomingEvent(
  events: LiveBelfryEvent[],
  nowMs: number,
): LiveBelfryEvent | null {
  const dated: Array<{ event: LiveBelfryEvent; startMs: number; endMs: number }> = [];
  for (const event of events) {
    const startMs = parseEventDateMs(event.start);
    if (startMs === null) continue;
    const endMs =
      parseEventDateMs(event.end, true) ?? parseEventDateMs(event.start, true) ?? startMs;
    dated.push({ event, startMs, endMs });
  }
  dated.sort((a, b) => a.startMs - b.startMs);
  const next = dated.find((entry) => entry.endMs >= nowMs);
  return next ? next.event : null;
}

function eventDateLabel(event: LiveBelfryEvent): string {
  if (event.end && event.end !== event.start) {
    return event.start ? `${event.start} – ${event.end}` : event.end;
  }
  return event.start || event.end || "";
}

/**
 * Answers timeframe-specific event questions ("this week", "today",
 * "this month", ...) from the live Belfry events feed. When no events fall in
 * the requested timeframe it says so and points at the next upcoming event
 * (name, date, URL) instead of refusing. Returns null when the question is not
 * a timeframe event query or the feed cannot answer it.
 */
export function buildEventTimeframeAnswer(
  question: string,
  liveEvents: LiveBelfryEvent[],
  now: Date = new Date(),
): GroundedChatResult | null {
  if (typeof question !== "string" || !EVENT_INTENT_PATTERN.test(question)) return null;
  if (!Array.isArray(liveEvents) || liveEvents.length === 0) return null;
  const nowMs = now.getTime();
  const timeframe = detectEventTimeframe(question, nowMs);
  if (!timeframe) return null;

  const inTimeframe = liveEvents.filter((event) =>
    eventOverlapsTimeframe(event, timeframe),
  );
  if (inTimeframe.length > 0) {
    const summaries = inTimeframe.slice(0, 3).map(liveEventFallbackSummary);
    const sources = getLiveEventSources(inTimeframe);
    return {
      answer: `Events ${timeframe.label}: ${summaries.join(" ")}`,
      grounded: true,
      sources,
    };
  }

  const nextEvent = findNextUpcomingEvent(liveEvents, nowMs);
  if (!nextEvent) return null;
  const dateText = eventDateLabel(nextEvent);
  const locationText = nextEvent.location
    ? ` at ${nextEvent.location}`
    : nextEvent.online
      ? " online"
      : "";
  const sourceUrl = nextEvent.url?.trim() || FALLBACK_EVENTS_PAGE_URL;
  const urlText = ` (${sourceUrl})`;
  return {
    answer: `There are no events scheduled ${timeframe.label}. The next upcoming event is ${nextEvent.title}${dateText ? ` on ${dateText}` : ""}${locationText}${urlText}.`,
    grounded: true,
    sources: [
      {
        kind: "website",
        title: nextEvent.title?.trim() || "Belfry event",
        url: sourceUrl,
      },
    ],
  };
}

/**
 * Deterministic grounded answer for inventory questions (shelf locations,
 * quantities, statuses, access rules). Returns null when the question does not
 * match any inventory item, category, or the catalog overview.
 */
export function buildInventoryChatResult(
  question: string,
  accessiblePages: WikiPage[],
): GroundedChatResult | null {
  const match = findInventoryAnswer(question);
  if (!match) return null;
  const pageBySlug = new Map(accessiblePages.map((page) => [page.slug, page]));
  const sources: ChatSource[] = [];
  const seen = new Set<string>();
  for (const slug of match.linkedPostSlugs) {
    if (seen.has(slug)) continue;
    const page = pageBySlug.get(slug);
    if (!page) continue;
    seen.add(slug);
    sources.push({
      title: page.title,
      url: `/wiki/${page.slug}`,
      slug: page.slug,
      kind: "wiki",
    });
  }
  return { answer: match.answer, grounded: true, sources };
}

/**
 * Honest keyword-overlap fallback used when GEMINI_API_KEY is missing or the
 * Gemini request fails. Returns a short grounded summary when there is clear
 * overlap with the accessible wiki pages, website facts, live events, or the
 * inventory catalog, and refuses otherwise.
 */
export function buildFallbackChatResponse(
  question: string,
  websiteText: string,
  accessiblePages: WikiPage[],
  liveEvents: LiveBelfryEvent[] = [],
  inventoryText = "",
): GroundedChatResult {
  const eventTimeframeAnswer = buildEventTimeframeAnswer(question, liveEvents);
  if (eventTimeframeAnswer) return eventTimeframeAnswer;

  if (inventoryText.trim()) {
    const inventoryResult = buildInventoryChatResult(question, accessiblePages);
    if (inventoryResult) return inventoryResult;
  }

  const questionTokens = tokenize(question);

  const wikiMatches = scoreWikiPages(questionTokens, accessiblePages)
    .filter((match) => match.score >= 2)
    .slice(0, 2);

  const eventMatches = scoreLiveEvents(questionTokens, liveEvents)
    .filter((match) => match.score >= 2)
    .slice(0, 2);

  const websiteTokens = new Set(tokenize(websiteText));
  const matchedWebsiteTokens = Array.from(new Set(questionTokens)).filter((token) =>
    websiteTokens.has(token),
  );
  const websiteMatched =
    matchedWebsiteTokens.length >= 2 ||
    matchedWebsiteTokens.some((token) => DISTINCTIVE_WEBSITE_TOKENS.has(token));

  if (wikiMatches.length === 0 && !websiteMatched && eventMatches.length === 0) {
    return { answer: REFUSAL_MESSAGE, grounded: false, sources: [] };
  }

  const parts: string[] = [];
  if (eventMatches.length > 0) {
    const summaries = eventMatches.map((match) => liveEventFallbackSummary(match.event));
    parts.push(`Upcoming events from Belfry: ${summaries.join(" ")}`);
  }

  if (websiteMatched) {
    parts.push(
      `Valley of the Commons (${WEBSITE_SOURCE.edition}) runs ${WEBSITE_SOURCE.dates} at ${WEBSITE_SOURCE.location}.`,
    );

    const quoteMatched = matchedWebsiteTokens.some(
      (token) => token === "graeber" || token === "david" || token === "quote",
    );
    if (quoteMatched) {
      parts.push(
        `The official website quotes ${WEBSITE_SOURCE.quote.author}: "${WEBSITE_SOURCE.quote.text}"`,
      );
    }

    const weeks = matchedWebsiteWeeks(questionTokens);
    if (weeks.length > 0) {
      for (const week of weeks.slice(0, 2)) {
        parts.push(`Week ${week.number} — ${week.title}: ${week.description}`);
      }
    } else if (!quoteMatched) {
      parts.push(
        `${WEBSITE_SOURCE.overview.tagline} ${WEBSITE_SOURCE.overview.statements[0]}`,
      );
    }
  }

  if (wikiMatches.length > 0) {
    const snippets = wikiMatches.map(
      (match) => `${match.page.title} — ${wikiExcerpt(match.page)}`,
    );
    parts.push(`From the wiki: ${snippets.join(" ")}`);
  }

  const sources: ChatSource[] = [];
  const seenSlugs = new Set<string>();
  for (const match of wikiMatches) {
    if (seenSlugs.has(match.page.slug)) continue;
    seenSlugs.add(match.page.slug);
    sources.push({
      title: match.page.title,
      url: `/wiki/${match.page.slug}`,
      slug: match.page.slug,
      kind: "wiki",
    });
  }
  if (websiteMatched) {
    sources.push({
      title: "valleyofthecommons.com",
      url: "https://valleyofthecommons.com/",
      kind: "website",
    });
  }
  for (const source of getLiveEventSources(
    eventMatches.map((match) => match.event),
  )) {
    if (sources.some((existing) => existing.url === source.url)) continue;
    sources.push(source);
  }

  return { answer: parts.join(" "), grounded: true, sources };
}
