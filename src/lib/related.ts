import {
  listWikiPages,
  type EntryType,
  type WikiPage,
} from "./db";
import {
  countWikiEntries,
  ensureQdrantCollections,
  searchWikiEntries,
  syncAllPagesToQdrant,
} from "./qdrant";

export type RelatedSource = "qdrant" | "sqlite-fallback";
export type SuggestedAction = "thread" | "link" | "new";

export interface RelatedMatch {
  slug: string;
  title: string;
  category: string;
  entryType: EntryType;
  summary: string;
  score: number;
  matchReason: string;
}

export interface RelatedSearchInput {
  title?: string;
  summary?: string;
  content?: string;
  excludeSlug?: string;
}

export interface RelatedSearchResult {
  matches: RelatedMatch[];
  suggestedAction: SuggestedAction;
  source: RelatedSource;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "has",
  "have", "how", "in", "into", "is", "it", "its", "of", "on", "or", "our", "that",
  "the", "their", "this", "to", "was", "were", "what", "when", "where", "which",
  "who", "will", "with", "your", "you", "can", "do", "does", "not", "if", "we",
  "they", "them", "there", "then", "than", "so", "up", "out", "about", "all",
  "any", "just", "more", "most", "no", "only", "other", "some", "such", "use",
  "using", "used", "also", "over", "after", "before", "each", "every", "here",
]);

export function significantTokens(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
  return Array.from(new Set(tokens));
}

function entryPreferenceMultiplier(entryType: EntryType): number {
  if (entryType === "post" || entryType === "wiki") return 1;
  if (entryType === "blog") return 0.97;
  return 0.82;
}

function combinedQuery(input: RelatedSearchInput): string {
  const parts = [input.title, input.summary, input.content]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean);
  if (parts.length === 0) return "";
  // Keep the query compact so embedding providers stay within token limits.
  const query = parts.join("\n\n");
  return query.length > 6000 ? query.slice(0, 6000) : query;
}

function queryTokensFor(input: RelatedSearchInput): string[] {
  const ordered = [
    ...significantTokens(input.title ?? ""),
    ...significantTokens(input.summary ?? ""),
    ...significantTokens((input.content ?? "").slice(0, 4000)),
  ];
  const unique = Array.from(new Set(ordered));
  return unique.slice(0, 60);
}

function buildMatchReason(page: WikiPage, queryTokens: string[], semantic: boolean): string {
  const titleTokens = new Set(significantTokens(page.title));
  const summaryTokens = new Set(significantTokens(page.summary));
  const matched = queryTokens
    .filter((token) => titleTokens.has(token) || summaryTokens.has(token))
    .slice(0, 5);
  if (matched.length > 0) {
    const prefix = semantic ? "Semantic match" : "Keyword match";
    return `${prefix} · shares ${matched.join(", ")}`;
  }
  return semantic ? "Semantic similarity via Qdrant" : "Keyword overlap";
}

function toMatch(page: WikiPage, score: number, matchReason: string): RelatedMatch {
  const clamped = Math.max(0, Math.min(1, score));
  return {
    slug: page.slug,
    title: page.title,
    category: page.category,
    entryType: page.entryType,
    summary: page.summary,
    score: Math.round(clamped * 1000) / 1000,
    matchReason,
  };
}

function hasStrongOverlap(input: RelatedSearchInput, match: RelatedMatch): boolean {
  const inputTitleTokens = significantTokens(input.title ?? "");
  const matchTitleTokens = significantTokens(match.title);
  if (inputTitleTokens.length > 0 && matchTitleTokens.length > 0) {
    const matchTitleSet = new Set(matchTitleTokens);
    const inputTitleSet = new Set(inputTitleTokens);
    const shared = inputTitleTokens.filter((token) => matchTitleSet.has(token));
    if (shared.length >= 2) {
      const minLen = Math.min(inputTitleSet.size, matchTitleSet.size);
      if (minLen > 0 && shared.length / minLen >= 0.5) return true;
    }
  }

  const queryTokens = new Set(
    significantTokens(`${input.title ?? ""} ${input.summary ?? ""}`),
  );
  const matchTopic = new Set(significantTokens(`${match.title} ${match.summary}`));
  if (queryTokens.size === 0 || matchTopic.size === 0) return false;
  let shared = 0;
  for (const token of queryTokens) {
    if (matchTopic.has(token)) shared += 1;
  }
  return shared >= 3 && shared / Math.min(queryTokens.size, matchTopic.size) >= 0.4;
}

export function decideSuggestedAction(
  input: RelatedSearchInput,
  matches: RelatedMatch[],
): SuggestedAction {
  const top = matches[0];
  if (!top) return "new";
  if (top.score >= 0.22 || hasStrongOverlap(input, top)) return "thread";
  if (top.score >= 0.10) return "link";
  return "new";
}

function sqliteRelatedFallback(
  input: RelatedSearchInput,
  queryTokens: string[],
): RelatedMatch[] {
  const excludeSlug = input.excludeSlug?.trim();
  // Only top-level posts are suggested as related pages; threads are sub-posts.
  const pages = listWikiPages({ status: "published", topLevel: true });
  const matches: RelatedMatch[] = [];

  for (const page of pages) {
    if (excludeSlug && page.slug === excludeSlug) continue;
    const titleTokens = new Set(significantTokens(page.title));
    const summaryTokens = new Set(significantTokens(page.summary));
    const categoryTokens = new Set(significantTokens(page.category));
    const bodyTokens = new Set(
      significantTokens(`${page.markdownBody} ${page.rules.join(" ")} ${page.highlights
        .map((highlight) => `${highlight.label} ${highlight.note ?? ""}`)
        .join(" ")}`),
    );

    let weighted = 0;
    const matchedTerms: string[] = [];
    for (const token of queryTokens) {
      if (titleTokens.has(token)) {
        weighted += 3;
        matchedTerms.push(token);
      } else if (summaryTokens.has(token)) {
        weighted += 2;
        matchedTerms.push(token);
      } else if (categoryTokens.has(token)) {
        weighted += 1.5;
        matchedTerms.push(token);
      } else if (bodyTokens.has(token)) {
        weighted += 1;
        matchedTerms.push(token);
      }
    }
    if (weighted <= 0) continue;

    const denominator = Math.max(1, queryTokens.length) * 3;
    const score =
      Math.min(1, weighted / denominator) * entryPreferenceMultiplier(page.entryType);
    const reason =
      matchedTerms.length > 0
        ? `Keyword match · shares ${matchedTerms.slice(0, 5).join(", ")}`
        : "Keyword overlap";
    matches.push(toMatch(page, score, reason));
  }

  return matches
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 5);
}

function mapPageToEntryType(value: unknown, fallback: EntryType): EntryType {
  if (value === "post" || value === "wiki" || value === "blog" || value === "thread") {
    return value;
  }
  return fallback;
}

async function qdrantRelated(
  input: RelatedSearchInput,
  query: string,
  queryTokens: string[],
): Promise<RelatedMatch[]> {
  await ensureQdrantCollections();
  const count = await countWikiEntries();
  if (count === 0) {
    await syncAllPagesToQdrant();
  }

  const excludeSlug = input.excludeSlug?.trim();
  const raw = await searchWikiEntries(query, { limit: 20, topLevelOnly: true });
  // Related suggestions only include top-level posts (entry_type != 'thread').
  const pagesBySlug = new Map(
    listWikiPages({ topLevel: true }).map((page) => [page.slug, page]),
  );

  const matches: RelatedMatch[] = [];
  const seen = new Set<string>();
  for (const hit of raw) {
    const slug = String(hit.payload.slug ?? "");
    if (!slug) continue;
    if (excludeSlug && slug === excludeSlug) continue;
    if (seen.has(slug)) continue;
    const page = pagesBySlug.get(slug);
    if (!page) continue;
    if (page.status !== "published") continue;
    if (page.entryType === "thread") continue;
    seen.add(slug);

    const entryType = mapPageToEntryType(hit.payload.entry_type, page.entryType);
    if (entryType === "thread") continue;
    const pageWithType: WikiPage = { ...page, entryType };
    const score = hit.score * entryPreferenceMultiplier(entryType);
    const reason = buildMatchReason(pageWithType, queryTokens, true);
    matches.push(toMatch(pageWithType, score, reason));
  }

  return matches
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 5);
}

/**
 * Finds related top-level posts for a draft using Qdrant semantic search,
 * falling back to SQLite keyword scoring when Qdrant is unavailable.
 */
export async function findRelatedPages(
  input: RelatedSearchInput,
): Promise<RelatedSearchResult> {
  const query = combinedQuery(input);
  if (!query) {
    return { matches: [], suggestedAction: "new", source: "sqlite-fallback" };
  }
  const queryTokens = queryTokensFor(input);

  try {
    const matches = await qdrantRelated(input, query, queryTokens);
    return {
      matches,
      suggestedAction: decideSuggestedAction(input, matches),
      source: "qdrant",
    };
  } catch {
    const matches = sqliteRelatedFallback(input, queryTokens);
    return {
      matches,
      suggestedAction: decideSuggestedAction(input, matches),
      source: "sqlite-fallback",
    };
  }
}
