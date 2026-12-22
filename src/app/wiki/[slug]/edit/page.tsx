import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { WikiEditorClient } from "@/components/WikiEditorClient";
import { WikiShell } from "@/components/WikiShell";
import { getWikiPageBySlug, listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  return { title: page ? `Edit ${page.title}` : "Edit page" };
}

export default async function EditWikiPage({ params }: { params: Params }) {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) notFound();

  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiEditorClient
        mode="edit"
        rooms={rooms}
        pages={pages.filter((entry) => entry.entryType === "wiki")}
        page={page}
      />
    </WikiShell>
  );
}
