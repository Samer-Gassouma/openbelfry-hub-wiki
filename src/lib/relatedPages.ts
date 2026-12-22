import type { RelatedPageMeta } from "./hub-constants";
import type { RelatedSearchInput } from "./related";

export const MAX_RELATED_PAGES = 4;
export const RELATED_LOOKUP_TIMEOUT_MS = 1500;
export const RELATED_CONTENT_LIMIT = 4000;

/** Minimal page shape the related-pages builder depends on. */
export interface RelatedPageRecord {
  slug: string;
  title: string;
  summary: string;
  category: string;
  entryType: RelatedPageMeta["entryType"];
  status: string;
  markdownBody?: string;
  relatedSlugs: string[];
}

export interface RelatedPagesDeps {
  getPageBySlug: (slug: string) => RelatedPageRecord | undefined | null;
  listPages: () => RelatedPageRecord[];
  findRelated: (input: RelatedSearchInput) => Promise<{ matches: Array<{ slug: string }> }>;
  timeoutMs?: number;
}

function toMeta(page: RelatedPageRecord): RelatedPageMeta {
  return {
    slug: page.slug,
    title: page.title,
    category: page.category,
    summary: page.summary,
    entryType: page.entryType,
  };
}

function isPublished(page: RelatedPageRecord | undefined | null): page is RelatedPageRecord {
  return Boolean(page) && page!.status === "published";
}

async function findRelatedWithTimeout(
  input: RelatedSearchInput,
  deps: RelatedPagesDeps,
): Promise<{ matches: Array<{ slug: string }> } | null> {
  const timeoutMs = deps.timeoutMs ?? RELATED_LOOKUP_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const lookup = Promise.resolve()
      .then(() => deps.findRelated(input))
      .catch(() => null);
    return await Promise.race([lookup, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Builds up to MAX_RELATED_PAGES related page metas for a wiki page:
 * explicit relatedSlugs first, then backlinks, then semantic suggestions
 * from findRelatedPages (best-effort, bounded by a timeout).
 */
export async function buildRelatedPages(
  page: RelatedPageRecord,
  deps: RelatedPagesDeps,
): Promise<RelatedPageMeta[]> {
  const relatedPages: RelatedPageMeta[] = [];
  const seen = new Set<string>([page.slug]);

  const push = (candidate: RelatedPageRecord | undefined | null) => {
    if (relatedPages.length >= MAX_RELATED_PAGES) return;
    if (!isPublished(candidate)) return;
    if (seen.has(candidate.slug)) return;
    seen.add(candidate.slug);
    relatedPages.push(toMeta(candidate));
  };

  // Explicit related links.
  for (const relatedSlug of page.relatedSlugs) {
    if (seen.has(relatedSlug)) continue;
    push(deps.getPageBySlug(relatedSlug));
  }

  // Backlinks: pages that explicitly list this page in their related_slugs.
  for (const candidate of deps.listPages()) {
    if (relatedPages.length >= MAX_RELATED_PAGES) break;
    if (seen.has(candidate.slug)) continue;
    if (!candidate.relatedSlugs.includes(page.slug)) continue;
    push(candidate);
  }

  if (relatedPages.length >= MAX_RELATED_PAGES) return relatedPages;

  const result = await findRelatedWithTimeout(
    {
      title: page.title,
      summary: page.summary,
      content: (page.markdownBody ?? "").slice(0, RELATED_CONTENT_LIMIT),
      excludeSlug: page.slug,
    },
    deps,
  );

  for (const match of result?.matches ?? []) {
    if (relatedPages.length >= MAX_RELATED_PAGES) break;
    if (!match?.slug || seen.has(match.slug)) continue;
    push(deps.getPageBySlug(match.slug));
  }

  return relatedPages;
}
