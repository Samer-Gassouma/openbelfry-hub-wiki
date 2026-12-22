import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { WikiArticleClient } from "@/components/WikiArticleClient";
import { WikiShell } from "@/components/WikiShell";
import {
  getRoom,
  getWikiPageBySlug,
  listRooms,
  listThreadsByParentSlug,
  listWikiPages,
} from "@/lib/db";
import type { RelatedPageMeta } from "@/lib/hub-constants";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) return { title: "Page not found" };
  return {
    title: page.title,
    description: page.summary,
  };
}

function relatedMeta(
  page: NonNullable<ReturnType<typeof getWikiPageBySlug>>,
): RelatedPageMeta {
  return {
    slug: page.slug,
    title: page.title,
    category: page.category,
    summary: page.summary,
    entryType: page.entryType,
  };
}

export default async function WikiDetailPage({ params }: { params: Params }) {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) notFound();

  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });
  const room = page.roomId ? getRoom(page.roomId) : null;
  const threads = listThreadsByParentSlug(page.slug);
  const parentPage = page.parentSlug ? getWikiPageBySlug(page.parentSlug) : null;

  const relatedPages: RelatedPageMeta[] = [];
  const seen = new Set<string>([page.slug]);

  for (const relatedSlug of page.relatedSlugs) {
    if (seen.has(relatedSlug)) continue;
    const related = getWikiPageBySlug(relatedSlug);
    if (!related) continue;
    seen.add(related.slug);
    relatedPages.push(relatedMeta(related));
  }

  // Backlinks: pages that explicitly list this page in their related_slugs.
  const allPages = listWikiPages();
  for (const candidate of allPages) {
    if (seen.has(candidate.slug)) continue;
    if (!candidate.relatedSlugs.includes(page.slug)) continue;
    seen.add(candidate.slug);
    relatedPages.push(relatedMeta(candidate));
  }

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiArticleClient
        page={page}
        room={room}
        threads={threads}
        relatedPages={relatedPages}
        parentPage={parentPage}
      />
    </WikiShell>
  );
}
