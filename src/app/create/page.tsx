import type { Metadata } from "next";

import { WikiEditorClient } from "@/components/WikiEditorClient";
import { WikiShell } from "@/components/WikiShell";
import { isEntryType, listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "New post",
  description:
    "Create a new post or sub-post for the Valley of the Commons Wiki — by typing, voice note, or walk-and-talk video.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

type CreateMode = "type" | "voice" | "video";

function parseMode(value: string | undefined): CreateMode {
  if (value === "voice" || value === "video" || value === "type") return value;
  return "type";
}

export default async function CreatePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const typeRaw = firstParam(params.type)?.trim();
  const parentRaw = firstParam(params.parent)?.trim();
  const modeRaw = firstParam(params.mode)?.trim();

  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiEditorClient
        mode="create"
        rooms={rooms}
        pages={pages}
        initialEntryType={isEntryType(typeRaw) ? typeRaw : undefined}
        initialParentSlug={parentRaw || null}
        initialMode={parseMode(modeRaw)}
      />
    </WikiShell>
  );
}
