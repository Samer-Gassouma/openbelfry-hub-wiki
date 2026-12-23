import { NextResponse } from "next/server";

import { getDbStats } from "@/lib/db";
import { fallbackHeaders } from "@/lib/fallback-fetch";
import { ensurePgHydrated, isPostgresEnabled } from "@/lib/pg";
import {
  checkQdrantHealth,
  countWikiEntries,
  ensureQdrantCollections,
  getEmbeddingModel,
  listStoredEmbeddingModels,
  reindexAllPagesInQdrant,
  syncAllPagesToQdrant,
} from "@/lib/qdrant";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { getVoiceEngineUrl } from "@/lib/voice-utils";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const VOICE_ENGINE_HEALTH_TIMEOUT_MS = 2_500;

interface VoiceEngineHealth {
  ok: boolean;
  url: string;
  stt: string | null;
  tts: string | null;
  voice: string | null;
  error?: string;
}

async function checkVoiceEngineHealth(): Promise<VoiceEngineHealth> {
  const url = getVoiceEngineUrl();
  try {
    const response = await fetch(`${url}/health`, {
      method: "GET",
      headers: fallbackHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(VOICE_ENGINE_HEALTH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return {
        ok: false,
        url,
        stt: null,
        tts: null,
        voice: null,
        error: `HTTP ${response.status}`,
      };
    }
    const payload = (await response.json()) as {
      ok?: unknown;
      stt?: unknown;
      tts?: unknown;
      voice?: unknown;
    };
    return {
      ok: payload.ok !== false,
      url,
      stt: typeof payload.stt === "string" ? payload.stt : null,
      tts: typeof payload.tts === "string" ? payload.tts : null,
      voice: typeof payload.voice === "string" ? payload.voice : null,
    };
  } catch (error) {
    return {
      ok: false,
      url,
      stt: null,
      tts: null,
      voice: null,
      error: error instanceof Error ? error.message : "unreachable",
    };
  }
}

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
  try {
    await ensurePgHydrated();
  } catch {
    // Health should still report SQLite/Qdrant status when Postgres is unreachable.
  }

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

  const [qdrantHealth, voiceEngineHealth] = await Promise.all([
    checkQdrantHealth(),
    checkVoiceEngineHealth(),
  ]);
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
      voiceEngine: voiceEngineHealth,
      sttPrimary: process.env.GROQ_API_KEY?.trim() ? "groq" : "local-voice-engine",
      postgresEnabled: isPostgresEnabled(),
      supabaseAuthConfigured: isSupabaseConfigured(),
      cloudAiConfigured: {
        groq: Boolean(process.env.GROQ_API_KEY?.trim()),
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      },
      fallbackConfigured: {
        voiceEngine: Boolean(process.env.VOICE_ENGINE_URL?.trim()),
        qdrant: Boolean(process.env.QDRANT_URL?.trim()),
      },
      embeddingModel: qdrantHealth.embeddingModel,
      timestamp: new Date().toISOString(),
    },
    { status: 200, headers: NO_STORE },
  );
}
