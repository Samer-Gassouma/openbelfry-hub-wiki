import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { HubFooter } from "@/components/HubFooter";
import { WikiEditorClient } from "@/components/WikiEditorClient";
import { getWikiPageBySlug, listRooms } from "@/lib/db";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  return { title: page ? `Edit ${page.title}` : "Edit guide" };
}

export default async function EditWikiPage({ params }: { params: Params }) {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) notFound();

  const rooms = listRooms();

  return (
    <div className="hub-shell">
      <main id="main" className="hub-main">
        <WikiEditorClient mode="edit" rooms={rooms} page={page} />
      </main>
      <HubFooter />
    </div>
  );
}
