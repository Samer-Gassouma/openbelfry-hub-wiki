import type { Metadata } from "next";

import { WikiEditorClient } from "@/components/WikiEditorClient";
import { WikiShell } from "@/components/WikiShell";
import { isEntryType, listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "New page",
  description: "Create a new wiki page, blog post, or thread for the Hack the Hub community wiki.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export default async function CreatePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const typeRaw = firstParam(params.type)?.trim();
  const parentRaw = firstParam(params.parent)?.trim();

  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiEditorClient
        mode="create"
        rooms={rooms}
        pages={pages.filter((page) => page.entryType === "wiki")}
        initialEntryType={isEntryType(typeRaw) ? typeRaw : undefined}
        initialParentSlug={parentRaw || null}
      />
    </WikiShell>
  );
}
