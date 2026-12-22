import { describe, expect, it, vi } from "vitest";

import {
  buildRelatedPages,
  type RelatedPageRecord,
  type RelatedPagesDeps,
} from "@/lib/relatedPages";

function makePage(
  slug: string,
  overrides: Partial<RelatedPageRecord> = {},
): RelatedPageRecord {
  return {
    slug,
    title: `Title ${slug}`,
    summary: `Summary ${slug}`,
    category: "general",
    entryType: "post",
    status: "published",
    markdownBody: `Body ${slug}`,
    relatedSlugs: [],
    ...overrides,
  };
}

function makeDeps(pages: RelatedPageRecord[], findRelated?: RelatedPagesDeps["findRelated"]) {
  const bySlug = new Map(pages.map((page) => [page.slug, page]));
  const find = vi.fn<RelatedPagesDeps["findRelated"]>(
    findRelated ?? (async () => ({ matches: [] })),
  );
  return {
    findRelated: find,
    deps: {
      getPageBySlug: (slug: string) => bySlug.get(slug),
      listPages: () => pages,
      findRelated: find,
      timeoutMs: 50,
    } satisfies RelatedPagesDeps,
  };
}

describe("buildRelatedPages", () => {
  it("puts explicit links then backlinks first, deduping and filtering unpublished/self", async () => {
    const target = makePage("target", { relatedSlugs: ["explicit-a", "missing", "draft-link", "target"] });
    const pages = [
      target,
      makePage("explicit-a", { relatedSlugs: ["target"] }),
      makePage("draft-link", { status: "draft" }),
      makePage("backlink-a", { relatedSlugs: ["target"] }),
      makePage("backlink-draft", { status: "draft", relatedSlugs: ["target"] }),
      makePage("explicit-a-dupe", { relatedSlugs: ["target"] }),
    ];
    const { deps, findRelated } = makeDeps(pages);
    const result = await buildRelatedPages(target, deps);
    expect(result.map((r) => r.slug)).toEqual(["explicit-a", "backlink-a", "explicit-a-dupe"]);
    // Fewer than 4, so semantic lookup runs; matches empty leaves result unchanged.
    expect(findRelated).toHaveBeenCalledTimes(1);
  });

  it("does not call semantic lookup when explicit links + backlinks fill 4", async () => {
    const target = makePage("target", { relatedSlugs: ["a", "b"] });
    const pages = [
      target,
      makePage("a"),
      makePage("b"),
      makePage("c", { relatedSlugs: ["target"] }),
      makePage("d", { relatedSlugs: ["target"] }),
      makePage("e", { relatedSlugs: ["target"] }),
    ];
    const { deps, findRelated } = makeDeps(pages);
    const result = await buildRelatedPages(target, deps);
    expect(result.map((r) => r.slug)).toEqual(["a", "b", "c", "d"]);
    expect(findRelated).not.toHaveBeenCalled();
  });

  it("tops up with semantic suggestions, skipping seen/unresolved/unpublished matches", async () => {
    const target = makePage("target", { markdownBody: "x".repeat(5000), relatedSlugs: ["a"] });
    const pages = [
      target,
      makePage("a"),
      makePage("sem-1"),
      makePage("sem-2"),
      makePage("sem-draft", { status: "draft" }),
      makePage("too-many"),
    ];
    const { deps, findRelated } = makeDeps(pages, async () => ({
      matches: [
        { slug: "a" },
        { slug: "missing" },
        { slug: "sem-draft" },
        { slug: "sem-1" },
        { slug: "sem-1" },
        { slug: "sem-2" },
        { slug: "too-many" },
      ],
    }));
    const result = await buildRelatedPages(target, deps);
    expect(result.map((r) => r.slug)).toEqual(["a", "sem-1", "sem-2", "too-many"]);
    expect(findRelated).toHaveBeenCalledWith({
      title: target.title,
      summary: target.summary,
      content: "x".repeat(4000),
      excludeSlug: "target",
    });
  });

  it("degrades gracefully when semantic lookup times out", async () => {
    const target = makePage("target", { relatedSlugs: ["a"] });
    const pages = [target, makePage("a"), makePage("sem-1")];
    const { deps } = makeDeps(pages, () => new Promise(() => {}));
    const start = Date.now();
    const result = await buildRelatedPages(target, deps);
    expect(result.map((r) => r.slug)).toEqual(["a"]);
    expect(Date.now() - start).toBeLessThan(500);
  });

  it("degrades gracefully when semantic lookup rejects", async () => {
    const target = makePage("target", { relatedSlugs: ["a"] });
    const pages = [target, makePage("a")];
    const { deps } = makeDeps(pages, async () => {
      throw new Error("qdrant down");
    });
    const result = await buildRelatedPages(target, deps);
    expect(result.map((r) => r.slug)).toEqual(["a"]);
  });
});
