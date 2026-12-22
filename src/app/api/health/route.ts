import { NextResponse } from "next/server";

import { getDbStats } from "@/lib/db";
import {
  checkQdrantHealth,
  countWikiEntries,
  ensureQdrantCollections,
  getEmbeddingModel,
  listStoredEmbeddingModels,
  reindexAllPagesInQdrant,
  syncAllPagesToQdrant,
} from "@/lib/qdrant";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

interface HealthGlobals {
  __openbelfryEmbeddingModelChecked?: boolean;
}

/** Runs the stored-embedding-model drift check at most once per process. */
function hasCheckedEmbeddingModel(): boolean {
  return Boolean((globalThis as unknown as HealthGlobals).__openbelfryEmbeddingModelChecked);
}

function markEmbeddingModelChecked(): void {
  (globalThis as unknown as HealthGlobals).__openbelfryEmbeddingModelChecked = true;
}

/**
 * GET /api/health
 *
 * Verifies SQLite and Qdrant connectivity. Triggers a lazy sync of seeded wiki
 * pages into Qdrant when the collection is empty or behind SQLite.
 */
export async function GET() {
  let sqlite: { ok: boolean; rooms: number; pages: number; revisions: number; path?: string };
  try {
    const stats = getDbStats();
    sqlite = { ok: true, ...stats };
  } catch (error) {
    sqlite = {
      ok: false,
      rooms: 0,
      pages: 0,
      revisions: 0,
      path: error instanceof Error ? error.message : "sqlite error",
    };
  }

  const qdrantHealth = await checkQdrantHealth();
  let synced: number | null = null;
  let qdrantError: string | undefined = qdrantHealth.error;
  let points: number | null = null;

  if (qdrantHealth.ok) {
    try {
      await ensureQdrantCollections();
      points = await countWikiEntries();
      if (points === 0 || (sqlite.ok && points < sqlite.pages)) {
        synced = await syncAllPagesToQdrant();
        points = await countWikiEntries();
      }
      if (!hasCheckedEmbeddingModel()) {
        const currentModel = getEmbeddingModel();
        const storedModels = points > 0 ? await listStoredEmbeddingModels() : [];
        if (storedModels.some((model) => model !== currentModel)) {
          synced = (synced ?? 0) + (await reindexAllPagesInQdrant());
          points = await countWikiEntries();
        }
        markEmbeddingModelChecked();
      }
    } catch (error) {
      qdrantError = error instanceof Error ? error.message : "qdrant error";
    }
  }

  const qdrantOk = Boolean(qdrantHealth.ok && !qdrantError);

  return NextResponse.json(
    {
      ok: sqlite.ok,
      status: sqlite.ok && qdrantOk ? "healthy" : "degraded",
      sqlite,
      qdrant: {
        ok: qdrantOk,
        url: qdrantHealth.url,
        collections: qdrantHealth.collections,
        embeddingModel: qdrantHealth.embeddingModel,
        points,
        synced,
        ...(qdrantError ? { error: qdrantError } : {}),
      },
      embeddingModel: qdrantHealth.embeddingModel,
      timestamp: new Date().toISOString(),
    },
    { status: 200, headers: NO_STORE },
  );
}
