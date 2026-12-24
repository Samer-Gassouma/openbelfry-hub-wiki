import type { Metadata } from "next";
import { Suspense } from "react";

import { SmartPostComposer, type ComposerTab } from "@/components/SmartPostComposer";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";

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

function parseMode(value: string | undefined): ComposerTab {
  if (value === "voice" || value === "video") return value;
  return "text";
}

export default async function CreatePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const parentRaw = firstParam(params.parent)?.trim();
  const modeRaw = firstParam(params.mode)?.trim();

  await ensurePgHydrated();
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <Suspense
        fallback={
          <div className="mx-auto max-w-3xl rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
            Loading composer…
          </div>
        }
      >
        <SmartPostComposer
          rooms={rooms}
          pages={pages}
          initialParentSlug={parentRaw || null}
          initialMode={parseMode(modeRaw)}
        />
      </Suspense>
    </WikiShell>
  );
}
