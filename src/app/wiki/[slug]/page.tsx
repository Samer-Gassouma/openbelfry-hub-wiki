import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { HubFooter } from "@/components/HubFooter";
import { WikiDetailClient } from "@/components/WikiDetailClient";
import { getRoom, getWikiPageBySlug } from "@/lib/db";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) return { title: "Guide not found" };
  return {
    title: page.title,
    description: page.summary,
  };
}

export default async function WikiDetailPage({ params }: { params: Params }) {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) notFound();

  const room = page.roomId ? getRoom(page.roomId) : null;

  return (
    <div className="hub-shell">
      <main id="main" className="hub-main">
        <WikiDetailClient page={page} room={room} />
      </main>
      <HubFooter />
    </div>
  );
}
