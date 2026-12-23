import { randomUUID } from "node:crypto";

import {
  createRoom,
  getDb,
  getWikiPageBySlug,
  listRooms,
  updateRoom,
  type Room,
} from "./db";
import { getVoiceEngineUrl } from "./voice-utils";
import { fallbackHeaders, isRateLimitOrQuotaError } from "./fallback-fetch";
import {
  deleteTableRowFromPg,
  isPostgresEnabled,
  syncTableRowById,
} from "./pg";

type Db = ReturnType<typeof getDb>;

export type CuratorActionType =
  | "create_space"
  | "edit_space"
  | "create_category"
  | "edit_category"
  | "merge_category"
  | "assign_post";

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  spaceId: string | null;
  color: string;
  icon: string;
  createdAt: string;
  updatedAt: string;
}

export interface CuratorAction {
  id: string;
  action: CuratorActionType;
  targetType: "space" | "category" | "post";
  targetId: string;
  targetName: string;
  reasoning: string;
  modelUsed: string;
  createdAt: string;
}

export type CuratorState = "ready" | "pulling" | "fallback";

export interface CuratorStatus {
  available: boolean;
  model: string;
  state: CuratorState;
  endpoint: string;
  engine?: string;
  latencyMs?: number;
  spacesCount: number;
  categoriesCount: number;
  actionsCount: number;
}

export interface SpaceSummary {
  id: string;
  name: string;
  description: string;
  zoneType: string;
  color: string;
}

export interface CategorySummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  spaceId: string | null;
  color: string;
  icon: string;
}

export interface CuratorActionLog {
  action: CuratorActionType;
  targetType: "space" | "category" | "post";
  targetId: string;
  targetName: string;
  reasoning: string;
}

export interface ClassifyPostInput {
  title: string;
  summary?: string;
  content: string;
  postSlug?: string;
  apply?: boolean;
}

export type ClassifyEngine = "gemini" | "local-embeddings" | "ollama" | "heuristic";

export interface ClassifyPostResult {
  space: SpaceSummary;
  category: CategorySummary;
  spaceAction: "assign" | "create" | "edit";
  categoryAction: "assign" | "create" | "edit";
  reasoning: string;
  modelUsed: string;
  engine: ClassifyEngine;
  applied: boolean;
  actions: CuratorAction[];
}

export interface OrganizeTaxonomyInput {
  apply?: boolean;
}

export interface OrganizeTaxonomyResult {
  summary: string;
  changes: CuratorActionLog[];
  modelUsed: string;
  applied: boolean;
}

type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
  space_id: string | null;
  color: string;
  icon: string;
  created_at: string;
  updated_at: string;
};

type ActionRow = {
  id: string;
  action: string;
  target_type: string;
  target_id: string;
  target_name: string;
  reasoning: string;
  model_used: string;
  created_at: string;
};

type AuditPageRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  markdown_body: string;
  room_id: string | null;
  category_id: string | null;
};

type TopicRule = {
  key: string;
  categoryName: string;
  categorySlug: string;
  categoryDescription: string;
  categoryColor: string;
  categoryIcon: string;
  spaceName: string;
  spaceDescription: string;
  keywords: string[];
};

const FALLBACK_MODEL = "fallback";
const OLLAMA_CHAT_TIMEOUT_MS = 45_000;
const OLLAMA_WARMUP_TIMEOUT_MS = 45_000;
const OLLAMA_KEEP_ALIVE = "30m";
const OLLAMA_TAGS_TIMEOUT_MS = 2_500;
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const DEFAULT_LOCAL_AGENT_MODEL = "qwen2.5:1.5b";
const DEFAULT_LOCAL_EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5";
const EMBEDDING_HEALTH_TIMEOUT_MS = 1_500;
const EMBEDDING_CLASSIFY_TIMEOUT_MS = 5_000;
const NEW_CATEGORY_SIMILARITY_THRESHOLD = 0.42;

const STOPWORDS = new Set([
  "a",
  "about",
  "all",
  "also",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "but",
  "by",
  "can",
  "for",
  "from",
  "get",
  "getting",
  "has",
  "have",
  "here",
  "how",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "like",
  "make",
  "making",
  "more",
  "most",
  "new",
  "not",
  "of",
  "on",
  "or",
  "our",
  "over",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "to",
  "under",
  "use",
  "used",
  "using",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "will",
  "with",
  "you",
  "your",
]);

const TAXONOMY_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "category",
  "categories",
  "for",
  "in",
  "of",
  "on",
  "post",
  "posts",
  "the",
  "to",
]);

const TOPIC_RULES: TopicRule[] = [
  {
    key: "guides",
    categoryName: "Guides & How-Tos",
    categorySlug: "guides-how-tos",
    categoryDescription:
      "Step-by-step guides, checklists, and practical how-to notes for living and working well at the hub.",
    categoryColor: "#2563eb",
    categoryIcon: "book-open",
    spaceName: "Guides & Learning Corner",
    spaceDescription:
      "Orientation guides, checklists, and step-by-step walkthroughs for newcomers and members.",
    keywords: [
      "guide",
      "how to",
      "how-to",
      "tutorial",
      "checklist",
      "instructions",
      "setup",
      "getting started",
      "walkthrough",
      "step by step",
      "manual",
      "packing",
      "prepare",
      "preparation",
      "orientation",
    ],
  },
  {
    key: "events",
    categoryName: "Events & Gatherings",
    categorySlug: "events-gatherings",
    categoryDescription:
      "Weekly sessions, talks, workshops, and community gatherings hosted in the hub and valley.",
    categoryColor: "#d97706",
    categoryIcon: "calendar-days",
    spaceName: "Events & Gathering Hall",
    spaceDescription: "Gatherings, sessions, talks, and shared community events.",
    keywords: [
      "event",
      "gathering",
      "meetup",
      "session",
      "talk",
      "lightning",
      "workshop",
      "festival",
      "party",
      "schedule",
      "calendar",
      "weekly",
      "demo",
      "meeting",
      "retreat",
      "celebration",
      "potluck",
    ],
  },
  {
    key: "operations",
    categoryName: "Community Operations",
    categorySlug: "community-operations",
    categoryDescription:
      "Roles, governance, house culture, accounts, safety, and everyday community operations.",
    categoryColor: "#7c3aed",
    categoryIcon: "users",
    spaceName: "Community Operations Desk",
    spaceDescription:
      "Governance, membership roles, house culture, safety, and day-to-day community operations.",
    keywords: [
      "role",
      "governance",
      "policy",
      "account",
      "culture",
      "safety",
      "rules",
      "moderation",
      "steward",
      "membership",
      "onboarding",
      "permission",
      "access",
      "sign in",
      "belfry",
      "community",
      "volunteer",
    ],
  },
  {
    key: "projects",
    categoryName: "Projects & Builds",
    categorySlug: "projects-builds",
    categoryDescription:
      "Open hardware, prototypes, repairs, and member-led builds with notes others can reproduce.",
    categoryColor: "#059669",
    categoryIcon: "hammer",
    spaceName: "Projects & Build Workshop",
    spaceDescription: "Hands-on projects, prototypes, repairs, and open hardware builds.",
    keywords: [
      "project",
      "build",
      "prototype",
      "hardware",
      "soldering",
      "3d print",
      "3d printer",
      "printer",
      "firmware",
      "code",
      "coding",
      "repair",
      "tool",
      "fabrication",
      "electronics",
      "design",
      "open source",
    ],
  },
  {
    key: "resources",
    categoryName: "Local Resources",
    categorySlug: "local-resources",
    categoryDescription:
      "Trails, rivers, kitchens, rooms, and local places and resources around the valley.",
    categoryColor: "#0891b2",
    categoryIcon: "map-pin",
    spaceName: "Local Resources & Places",
    spaceDescription: "Nearby places, shared rooms, trails, rivers, and local resources.",
    keywords: [
      "trail",
      "river",
      "mountain",
      "forest",
      "kitchen",
      "coffee",
      "espresso",
      "room",
      "coworking",
      "courtyard",
      "local",
      "valley",
      "village",
      "place",
      "spot",
      "resource",
      "directory",
      "map",
      "neighborhood",
      "alpine",
    ],
  },
];

const SEED_CATEGORIES: Array<{
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  icon: string;
}> = [
  {
    id: "cat-guides-how-tos",
    name: "Guides & How-Tos",
    slug: "guides-how-tos",
    description:
      "Step-by-step guides, checklists, and practical how-to notes for living and working well at the hub.",
    color: "#2563eb",
    icon: "book-open",
  },
  {
    id: "cat-events-gatherings",
    name: "Events & Gatherings",
    slug: "events-gatherings",
    description:
      "Weekly sessions, talks, workshops, and community gatherings hosted in the hub and valley.",
    color: "#d97706",
    icon: "calendar-days",
  },
  {
    id: "cat-community-operations",
    name: "Community Operations",
    slug: "community-operations",
    description:
      "Roles, governance, house culture, accounts, safety, and everyday community operations.",
    color: "#7c3aed",
    icon: "users",
  },
  {
    id: "cat-projects-builds",
    name: "Projects & Builds",
    slug: "projects-builds",
    description:
      "Open hardware, prototypes, repairs, and member-led builds with notes others can reproduce.",
    color: "#059669",
    icon: "hammer",
  },
  {
    id: "cat-local-resources",
    name: "Local Resources",
    slug: "local-resources",
    description:
      "Trails, rivers, kitchens, rooms, and local places and resources around the valley.",
    color: "#0891b2",
    icon: "map-pin",
  },
];

const ensuredDatabases = new WeakSet<object>();
const pullingModels = new Set<string>();
const warmingModels = new Set<string>();

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function getOllamaUrl(): string {
  const configured = process.env.OLLAMA_URL?.trim();
  return (configured || DEFAULT_OLLAMA_URL).replace(/\/+$/, "");
}

function getLocalAgentModel(): string {
  const configured = process.env.LOCAL_AGENT_MODEL?.trim();
  return configured || DEFAULT_LOCAL_AGENT_MODEL;
}

function getLocalEmbeddingModel(): string {
  const configured = process.env.LOCAL_EMBEDDING_MODEL?.trim();
  return configured || DEFAULT_LOCAL_EMBEDDING_MODEL;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Schema & seeding
// ---------------------------------------------------------------------------

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? "",
    spaceId: row.space_id ?? null,
    color: row.color || "#d97706",
    icon: row.icon || "folder",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAction(row: ActionRow): CuratorAction {
  return {
    id: row.id,
    action: row.action as CuratorActionType,
    targetType: row.target_type as CuratorAction["targetType"],
    targetId: row.target_id,
    targetName: row.target_name,
    reasoning: row.reasoning,
    modelUsed: row.model_used,
    createdAt: row.created_at,
  };
}

function ensureCuratorSchema(): Db {
  // getDb() creates the core rooms/wiki_pages schema as a side effect.
  const db = getDb();
  if (ensuredDatabases.has(db)) return db;

  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      space_id TEXT,
      color TEXT NOT NULL DEFAULT '#d97706',
      icon TEXT NOT NULL DEFAULT 'folder',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS curator_actions (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_name TEXT NOT NULL DEFAULT '',
      reasoning TEXT NOT NULL,
      model_used TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const pageColumns = db.prepare("PRAGMA table_info(wiki_pages)").all() as Array<{ name: string }>;
  if (!pageColumns.some((column) => column.name === "category_id")) {
    db.exec("ALTER TABLE wiki_pages ADD COLUMN category_id TEXT");
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wiki_pages_category_id ON wiki_pages(category_id);
    CREATE INDEX IF NOT EXISTS idx_curator_actions_created ON curator_actions(created_at);
  `);

  const count = (
    db.prepare("SELECT COUNT(*) AS count FROM categories").get() as { count: number }
  ).count;
  if (count === 0) {
    const now = nowIso();
    const insert = db.prepare(
      `INSERT OR IGNORE INTO categories
        (id, name, slug, description, space_id, color, icon, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    );
    const seed = db.transaction(() => {
      for (const category of SEED_CATEGORIES) {
        insert.run(
          category.id,
          category.name,
          category.slug,
          category.description,
          category.color,
          category.icon,
          now,
          now,
        );
      }
    });
    seed();
  }

  ensuredDatabases.add(db);
  return db;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return slug || "item";
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function scoreKeywords(text: string, target: string): number {
  const textTokens = new Set(tokenize(text));
  const lowerText = text.toLowerCase();
  let score = 0;
  for (const token of tokenize(target)) {
    if (textTokens.has(token)) {
      score += token.length >= 5 ? 2 : 1;
    } else if (token.length >= 5 && lowerText.includes(token)) {
      score += 1;
    }
  }
  return score;
}

function pickTopic(text: string): TopicRule | null {
  const lower = text.toLowerCase();
  const tokens = new Set(tokenize(text));
  let best: TopicRule | null = null;
  let bestScore = 0;

  for (const rule of TOPIC_RULES) {
    let score = 0;
    for (const keyword of rule.keywords) {
      if (keyword.includes(" ") || keyword.includes("-")) {
        if (lower.includes(keyword)) score += 3;
        continue;
      }
      if (tokens.has(keyword)) {
        score += 2;
      } else if (keyword.length >= 5) {
        for (const token of tokens) {
          if (token.startsWith(keyword)) {
            score += 1;
            break;
          }
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = rule;
    }
  }
  return best;
}

function uniqueCategorySlug(db: Db, name: string): string {
  const base = slugify(name);
  let candidate = base;
  let suffix = 2;
  while (db.prepare("SELECT 1 FROM categories WHERE slug = ?").get(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function uniqueCategoryId(db: Db, name: string): string {
  const base = `cat-${slugify(name)}`;
  let candidate = base;
  let suffix = 2;
  while (db.prepare("SELECT 1 FROM categories WHERE id = ?").get(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function uniqueRoomId(db: Db, name: string): string {
  const base = `space-${slugify(name)}`;
  let candidate = base;
  let suffix = 2;
  while (db.prepare("SELECT 1 FROM rooms WHERE id = ?").get(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function insertCategoryRow(
  db: Db,
  input: {
    id?: string;
    name: string;
    description?: string;
    spaceId?: string | null;
    color?: string;
    icon?: string;
  },
): Category {
  const now = nowIso();
  const name = input.name.trim() || "Untitled Category";
  const category: Category = {
    id: input.id ?? uniqueCategoryId(db, name),
    name,
    slug: uniqueCategorySlug(db, name),
    description: input.description?.trim() ?? "",
    spaceId: input.spaceId ?? null,
    color: input.color?.trim() || "#d97706",
    icon: input.icon?.trim() || "folder",
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(
    `INSERT INTO categories
      (id, name, slug, description, space_id, color, icon, created_at, updated_at)
     VALUES (@id, @name, @slug, @description, @spaceId, @color, @icon, @createdAt, @updatedAt)`,
  ).run(category);
  syncTableRowById(db, "categories", category.id);
  return category;
}

function logAction(
  db: Db,
  action: CuratorActionType,
  targetType: CuratorAction["targetType"],
  targetId: string,
  targetName: string,
  reasoning: string,
  modelUsed: string,
): CuratorAction {
  const entry: CuratorAction = {
    id: `act-${randomUUID()}`,
    action,
    targetType,
    targetId,
    targetName,
    reasoning,
    modelUsed,
    createdAt: nowIso(),
  };
  db.prepare(
    `INSERT INTO curator_actions
      (id, action, target_type, target_id, target_name, reasoning, model_used, created_at)
     VALUES (@id, @action, @targetType, @targetId, @targetName, @reasoning, @modelUsed, @createdAt)`,
  ).run(entry);
  syncTableRowById(db, "curator_actions", entry.id);
  return entry;
}

function syncWikiPageRow(db: Db, pageId: string): void {
  syncTableRowById(db, "wiki_pages", pageId);
}

function syncCategoryRow(db: Db, categoryId: string): void {
  syncTableRowById(db, "categories", categoryId);
}

function spaceToSummary(room: Room): SpaceSummary {
  return {
    id: room.id,
    name: room.name,
    description: room.description,
    zoneType: room.zoneType,
    color: room.color,
  };
}

function categoryToSummary(category: Category): CategorySummary {
  return {
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description,
    spaceId: category.spaceId,
    color: category.color,
    icon: category.icon,
  };
}

function findSpace(
  spaces: Room[],
  id?: string,
  name?: string,
): Room | undefined {
  if (id) {
    const byId = spaces.find((space) => space.id === id);
    if (byId) return byId;
  }
  if (name) {
    const raw = name.trim();
    const lower = raw.toLowerCase();
    return spaces.find(
      (space) =>
        space.id.toLowerCase() === lower ||
        space.name.trim().toLowerCase() === lower ||
        space.id === slugify(name),
    );
  }
  return undefined;
}

function findCategory(
  categories: Category[],
  id?: string,
  name?: string,
): Category | undefined {
  if (id) {
    const byId = categories.find((category) => category.id === id);
    if (byId) return byId;
  }
  if (name) {
    const raw = name.trim();
    const lower = raw.toLowerCase();
    return categories.find(
      (category) =>
        category.id.toLowerCase() === lower ||
        category.name.trim().toLowerCase() === lower ||
        category.slug === lower ||
        category.slug === slugify(name),
    );
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Ollama client
// ---------------------------------------------------------------------------

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeModelName(model: string): string {
  return model.includes(":") ? model : `${model}:latest`;
}

function hasModel(
  models: Array<{ name?: unknown; model?: unknown }>,
  model: string,
): boolean {
  const target = normalizeModelName(model);
  return models.some((entry) => {
    const name =
      typeof entry.name === "string"
        ? entry.name
        : typeof entry.model === "string"
          ? entry.model
          : "";
    return name.length > 0 && normalizeModelName(name) === target;
  });
}

/**
 * Keeps the local model loaded on CPU: an empty prompt with keep_alive refreshes
 * the model's idle timer, and loads it into memory when it is not resident yet.
 */
function warmModel(endpoint: string, model: string): void {
  if (warmingModels.has(model)) return;
  warmingModels.add(model);
  void fetchWithTimeout(
    `${endpoint}/api/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: "",
        stream: false,
        keep_alive: OLLAMA_KEEP_ALIVE,
        options: { num_predict: 1 },
      }),
    },
    OLLAMA_WARMUP_TIMEOUT_MS,
  )
    .then((response) => response.text().catch(() => ""))
    .catch(() => undefined)
    .finally(() => {
      warmingModels.delete(model);
    });
}

function triggerModelPull(endpoint: string, model: string): void {
  if (pullingModels.has(model)) return;
  pullingModels.add(model);
  const pullUrl = `${endpoint}/api/pull`;
  void fetchWithTimeout(
    pullUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: model, stream: false }),
    },
    OLLAMA_CHAT_TIMEOUT_MS,
  )
    .then((response) => response.text().catch(() => ""))
    .catch(() => undefined)
    .finally(() => {
      pullingModels.delete(model);
    });
}

export async function getCuratorStatus(): Promise<CuratorStatus> {
  const db = ensureCuratorSchema();
  const voiceEndpoint = getVoiceEngineUrl();
  const localModel = getLocalEmbeddingModel();

  const spacesCount = (db.prepare("SELECT COUNT(*) AS count FROM rooms").get() as { count: number })
    .count;
  const categoriesCount = (
    db.prepare("SELECT COUNT(*) AS count FROM categories").get() as { count: number }
  ).count;
  const actionsCount = (
    db.prepare("SELECT COUNT(*) AS count FROM curator_actions").get() as { count: number }
  ).count;
  const counts = { spacesCount, categoriesCount, actionsCount };

  // Primary engine: fast local ONNX embeddings served by voice-engine.
  const startedAt = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${voiceEndpoint}/health`,
      { method: "GET", headers: fallbackHeaders() },
      EMBEDDING_HEALTH_TIMEOUT_MS,
    );
    if (response.ok) {
      const body = (await response.json()) as {
        embeddings?: { ready?: unknown; model?: unknown };
      };
      if (body.embeddings?.ready === true) {
        const model =
          typeof body.embeddings.model === "string" && body.embeddings.model.trim()
            ? body.embeddings.model.trim()
            : localModel;
        return {
          ...counts,
          available: true,
          model,
          state: "ready",
          endpoint: voiceEndpoint,
          engine: "local-embeddings",
          latencyMs: Date.now() - startedAt,
        };
      }
    }
  } catch {
    // Fall through to Ollama/heuristic status checks.
  }

  const heuristicFallback: CuratorStatus = {
    ...counts,
    available: false,
    model: localModel,
    state: "fallback",
    endpoint: voiceEndpoint,
    engine: "heuristic",
  };

  if (!process.env.OLLAMA_URL?.trim()) {
    return heuristicFallback;
  }

  const endpoint = getOllamaUrl();
  const model = getLocalAgentModel();
  const base = { model, endpoint, ...counts, engine: "ollama" };

  try {
    const response = await fetchWithTimeout(
      `${endpoint}/api/tags`,
      { method: "GET" },
      OLLAMA_TAGS_TIMEOUT_MS,
    );
    if (!response.ok) {
      return { ...base, available: false, state: "fallback" };
    }
    const body = (await response.json()) as { models?: Array<{ name?: unknown; model?: unknown }> };
    const models = Array.isArray(body.models) ? body.models : [];
    if (hasModel(models, model)) {
      pullingModels.delete(model);
      warmModel(endpoint, model);
      return { ...base, available: true, state: "ready" };
    }
    triggerModelPull(endpoint, model);
    return { ...base, available: false, state: "pulling" };
  } catch {
    return heuristicFallback;
  }
}

// ---------------------------------------------------------------------------
// Local embedding classifier (voice-engine /classify)
// ---------------------------------------------------------------------------

interface ClassifyScore {
  id: string;
  label: string;
  score: number;
}

interface EmbeddingCandidate {
  id: string;
  label: string;
  description: string;
}

interface VoiceClassifyResult {
  model: string;
  scores: ClassifyScore[];
}

async function callLocalClassify(
  text: string,
  candidates: EmbeddingCandidate[],
  topK = 3,
): Promise<VoiceClassifyResult | null> {
  if (candidates.length === 0) return null;
  try {
    const response = await fetchWithTimeout(
      `${getVoiceEngineUrl()}/classify`,
      {
        method: "POST",
        headers: fallbackHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ text, candidates, top_k: topK }),
      },
      EMBEDDING_CLASSIFY_TIMEOUT_MS,
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { model?: unknown; scores?: unknown };
    const scores: ClassifyScore[] = Array.isArray(body.scores)
      ? body.scores
          .map((entry) => {
            const record = entry as { id?: unknown; label?: unknown; score?: unknown };
            if (
              !record ||
              typeof record.id !== "string" ||
              typeof record.score !== "number" ||
              !Number.isFinite(record.score)
            ) {
              return null;
            }
            return {
              id: record.id,
              label: typeof record.label === "string" ? record.label : record.id,
              score: record.score,
            };
          })
          .filter((entry): entry is ClassifyScore => entry !== null)
      : [];
    if (scores.length === 0) return null;
    return {
      model:
        typeof body.model === "string" && body.model.trim()
          ? body.model.trim()
          : getLocalEmbeddingModel(),
      scores: scores.sort((a, b) => b.score - a.score),
    };
  } catch {
    return null;
  }
}

function spaceCandidateText(space: Room): string {
  const identity = `${space.id} ${space.name}`.toLowerCase();
  const cues: string[] = [];
  if (
    space.zoneType.toLowerCase() === "outdoor" ||
    /outdoor|courtyard|garden|trail|yard/.test(identity)
  ) {
    cues.push("outdoor garden solar trails bike repair courtyard valley rivers forests alpine hiking");
  }
  if (/kitchen|coffee|dining|cafe/.test(identity)) {
    cues.push("kitchen coffee dinner food cooking meal espresso bar shared meals dishwashing");
  }
  if (/hardware|workshop|lab|maker|tech/.test(identity)) {
    cues.push(
      "hardware electronics soldering 3d printer workshop tools prototype repair fabrication engineering",
    );
  }
  if (/hall|gathering|event/.test(identity)) {
    cues.push("gathering hall events talks lightning talks demos community meals weekly sessions");
  }
  if (/coworking|quiet|booth|desk|office/.test(identity)) {
    cues.push("quiet coworking focus desks call booths reading nook office");
  }
  return [space.name, space.zoneType, space.description, cues.join(" ")]
    .filter((part) => part && part.trim())
    .join(". ");
}

function categoryDomainCues(category: Category): string {
  const identity = `${category.slug} ${category.name}`.toLowerCase();
  if (/project|build|maker|hardware|workshop/.test(identity)) {
    return "hardware, DIY, solar, water pump, bike repair, workshop, prototype, engineering, fabrication, construction, maker";
  }
  if (/event|gathering|social|calendar|festival/.test(identity)) {
    return "weekly dinner, meetup, festival, workshop event, calendar, celebration, gathering, party, talk";
  }
  if (/resource|local|place|directory/.test(identity)) {
    return "tools, suppliers, local shops, transport, map, utilities, services, emergency, groceries";
  }
  if (/governance|operation|community|policy/.test(identity)) {
    return "rules, stewardship, membership, consensus, voting, values, onboarding, guidelines";
  }
  if (/living|space|home|house|room|accommodation/.test(identity)) {
    return "rooms, accommodation, kitchen, cleaning, wifi, heating, maintenance, house info";
  }
  if (/guide|how.?to|learning/.test(identity)) {
    return "guide, how-to, tutorial, checklist, instructions, setup, getting started, walkthrough";
  }
  return "";
}

function categoryCandidateText(category: Category): string {
  return [category.name, category.description, categoryDomainCues(category)]
    .filter((part) => part && part.trim())
    .join(". ");
}

function findHeuristicCategory(
  text: string,
  categories: Category[],
): Category | undefined {
  const topic = pickTopic(text);
  if (!topic) return undefined;
  return categories.find(
    (category) =>
      category.slug === topic.categorySlug ||
      findCategoryNameMatch(category.name, topic.categoryName),
  );
}

async function classifyWithLocalEmbeddings(
  text: string,
  title: string,
  spaces: Room[],
  categories: Category[],
): Promise<{ decision: Decision; modelUsed: string; engine: ClassifyEngine } | null> {
  if (spaces.length === 0 && categories.length === 0) return null;
  const spaceCandidates: EmbeddingCandidate[] = spaces.map((space) => ({
    id: space.id,
    label: space.name,
    description: spaceCandidateText(space),
  }));
  const categoryCandidates: EmbeddingCandidate[] = categories.map((category) => ({
    id: category.id,
    label: category.name,
    description: categoryCandidateText(category),
  }));

  const [spaceResult, categoryResult] = await Promise.all([
    spaceCandidates.length > 0 ? callLocalClassify(text, spaceCandidates, 3) : Promise.resolve(null),
    categoryCandidates.length > 0
      ? callLocalClassify(text, categoryCandidates, 3)
      : Promise.resolve(null),
  ]);
  if (!spaceResult && !categoryResult) return null;
  const modelUsed = categoryResult?.model ?? spaceResult?.model ?? getLocalEmbeddingModel();
  const reasoningParts: string[] = [];

  // Space decision.
  let spaceAction: TaxonomyAction;
  let spaceId: string | undefined;
  let spaceName: string | undefined;
  let spaceDescription: string | undefined;
  let spaceZoneType: string | undefined;
  const topSpaceScore = spaceResult?.scores[0];
  const topSpace = topSpaceScore
    ? spaces.find((space) => space.id === topSpaceScore.id)
    : undefined;
  if (topSpace && topSpaceScore) {
    spaceAction = "assign";
    spaceId = topSpace.id;
    spaceName = topSpace.name;
    spaceDescription = topSpace.description;
    spaceZoneType = topSpace.zoneType;
    reasoningParts.push(
      `Local embeddings matched space "${topSpace.name}" (cosine ${topSpaceScore.score.toFixed(3)}).`,
    );
  } else {
    spaceAction = "create";
    const topic = pickTopic(text);
    spaceName = topic ? topic.spaceName : deriveSpaceNameFromTitle(title);
    spaceDescription = topic?.spaceDescription ?? createSpaceDescription(spaceName);
    spaceZoneType = "indoor";
    reasoningParts.push(
      `Local embeddings found no matching space, so "${spaceName}" is suggested.`,
    );
  }

  // Category decision.
  let categoryAction: TaxonomyAction;
  let categoryId: string | undefined;
  let categoryName: string | undefined;
  let categoryDescription: string | undefined;
  let categoryColor: string | undefined;
  let categoryIcon: string | undefined;
  const topCategoryScore = categoryResult?.scores[0];
  const topCategory = topCategoryScore
    ? categories.find((category) => category.id === topCategoryScore.id)
    : undefined;
  if (!topCategory || !topCategoryScore) {
    const topic = pickTopic(text);
    categoryAction = "create";
    categoryName = topic?.categoryName ?? deriveTopicNameFromTitle(title);
    categoryDescription =
      topic?.categoryDescription ?? createCategoryDescription(categoryName);
    categoryColor = topic?.categoryColor;
    categoryIcon = topic?.categoryIcon;
    reasoningParts.push(
      `Local embeddings found no existing category, so "${categoryName}" is suggested.`,
    );
  } else if (
    topCategoryScore.score < NEW_CATEGORY_SIMILARITY_THRESHOLD &&
    !findHeuristicCategory(text, categories)
  ) {
    categoryAction = "create";
    categoryName = deriveTopicNameFromTitle(title);
    categoryDescription = createCategoryDescription(categoryName);
    reasoningParts.push(
      `Top category "${topCategory.name}" similarity ${topCategoryScore.score.toFixed(3)} is below ${NEW_CATEGORY_SIMILARITY_THRESHOLD}, so new category "${categoryName}" is suggested.`,
    );
  } else {
    categoryAction = "assign";
    categoryId = topCategory.id;
    categoryName = topCategory.name;
    categoryDescription = topCategory.description;
    reasoningParts.push(
      `Local embeddings matched category "${topCategory.name}" (cosine ${topCategoryScore.score.toFixed(3)}).`,
    );
  }

  return {
    decision: {
      spaceAction,
      spaceId,
      spaceName,
      spaceDescription,
      spaceZoneType,
      categoryAction,
      categoryId,
      categoryName,
      categoryDescription,
      categoryColor,
      categoryIcon,
      reasoning: reasoningParts.join(" "),
    },
    modelUsed,
    engine: "local-embeddings",
  };
}

async function decideClassification(
  text: string,
  title: string,
  spaces: Room[],
  categories: Category[],
): Promise<{ decision: Decision; modelUsed: string; engine: ClassifyEngine }> {
  const gemini = await classifyWithGemini(text, title, spaces, categories);
  if (gemini) return gemini;
  const local = await classifyWithLocalEmbeddings(text, title, spaces, categories);
  if (local) return local;
  return {
    decision: deterministicDecision(text, title, spaces, categories),
    modelUsed: FALLBACK_MODEL,
    engine: "heuristic",
  };
}

/** Primary cloud classifier: Gemini, with graceful fallback to local engines. */
async function classifyWithGemini(
  text: string,
  title: string,
  spaces: Room[],
  categories: Category[],
): Promise<{ decision: Decision; modelUsed: string; engine: ClassifyEngine } | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const spaceList = spaces
    .map((space) => `- ${space.id} | ${space.name} | ${space.description}`)
    .join("\n");
  const categoryList = categories
    .map((category) => `- ${category.id} | ${category.name} | ${category.description}`)
    .join("\n");
  const prompt = `Classify this community wiki post into an existing hub space and category, or suggest new ones when nothing fits.

Title: ${title || "(none)"}
Post:
"""
${text.slice(0, 6000)}
"""

Existing spaces:
${spaceList || "(none)"}

Existing categories:
${categoryList || "(none)"}

Return ONLY a JSON object:
{
  "spaceAction": "assign" | "create",
  "spaceId": string | null,
  "spaceName": string,
  "spaceDescription": string,
  "spaceZoneType": "indoor" | "outdoor",
  "categoryAction": "assign" | "create",
  "categoryId": string | null,
  "categoryName": string,
  "categoryDescription": string,
  "reasoning": string
}`;
  try {
    const response = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
        }),
      },
      15_000,
    );
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (isRateLimitOrQuotaError(response.status, body)) {
        console.warn(
          `[curator] Gemini classify rate-limited (HTTP ${response.status}); falling back to local embeddings.`,
        );
      }
      return null;
    }
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (!raw) return null;
    const jsonStart = raw.indexOf("{");
    const jsonEnd = raw.lastIndexOf("}");
    if (jsonStart < 0 || jsonEnd <= jsonStart) return null;
    const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>;
    const str = (value: unknown): string | undefined =>
      typeof value === "string" && value.trim() ? value.trim() : undefined;

    const categoryAction: TaxonomyAction =
      parsed.categoryAction === "create" ? "create" : "assign";
    const spaceAction: TaxonomyAction =
      parsed.spaceAction === "create" ? "create" : "assign";

    const spaceId = str(parsed.spaceId);
    const space = spaceId ? spaces.find((entry) => entry.id === spaceId) : undefined;
    if (spaceAction === "assign" && !space) return null;
    const categoryId = str(parsed.categoryId);
    const category = categoryId ? categories.find((entry) => entry.id === categoryId) : undefined;
    if (categoryAction === "assign" && !category) return null;

    const decision: Decision = {
      spaceAction,
      spaceId: space?.id,
      spaceName: space?.name ?? str(parsed.spaceName),
      spaceDescription: space?.description ?? str(parsed.spaceDescription),
      spaceZoneType: space?.zoneType ?? (parsed.spaceZoneType === "outdoor" ? "outdoor" : "indoor"),
      categoryAction,
      categoryId: category?.id,
      categoryName: category?.name ?? str(parsed.categoryName),
      categoryDescription: category?.description ?? str(parsed.categoryDescription),
      categoryColor: str(parsed.categoryColor),
      categoryIcon: str(parsed.categoryIcon),
      reasoning: str(parsed.reasoning) ?? "Classified by Gemini.",
    };
    return { decision, modelUsed: `gemini:${model}`, engine: "gemini" };
  } catch (error) {
    console.warn(
      "[curator] Gemini classify failed:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

// ---------------------------------------------------------------------------
// Deterministic classifier
// ---------------------------------------------------------------------------

type TaxonomyAction = "assign" | "create" | "edit";

interface Decision {
  spaceAction: TaxonomyAction;
  spaceId?: string;
  spaceName?: string;
  spaceDescription?: string;
  spaceZoneType?: string;
  categoryAction: TaxonomyAction;
  categoryId?: string;
  categoryName?: string;
  categoryDescription?: string;
  categoryColor?: string;
  categoryIcon?: string;
  reasoning: string;
}

const TOPIC_NAME_STOPWORDS = new Set([
  "a",
  "about",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "guide",
  "guides",
  "how",
  "in",
  "into",
  "is",
  "it",
  "its",
  "my",
  "new",
  "note",
  "notes",
  "of",
  "on",
  "or",
  "our",
  "post",
  "posts",
  "the",
  "to",
  "update",
  "updates",
  "was",
  "were",
  "what",
  "when",
  "where",
  "why",
  "with",
  "your",
]);

function titleCaseTopicWord(word: string): string {
  if (!word) return word;
  if (/^[A-Z0-9]{2,}$/.test(word)) return word;
  return `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`;
}

/** Derives a clean, short topic name from a post title, e.g. "Solar Water Pump". */
function deriveTopicNameFromTitle(title: string): string {
  const words = title
    .replace(/[^A-Za-z0-9\s-]+/g, " ")
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const seen = new Set<string>();
  const significant: string[] = [];
  for (const word of words) {
    const lower = word.toLowerCase();
    if (lower.length < 2 || TOPIC_NAME_STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    significant.push(word);
  }
  const chosen = (significant.length > 0 ? significant : words).slice(0, 3);
  if (chosen.length === 0) return "Community";
  return chosen.map(titleCaseTopicWord).join(" ");
}

function deriveSpaceNameFromTitle(title: string): string {
  return `${deriveTopicNameFromTitle(title)} Space`;
}

function createSpaceDescription(name: string): string {
  return `Shared space for ${name} notes, setup details, and community updates.`;
}

function createCategoryDescription(name: string): string {
  return `Posts, guides, and updates related to ${name}.`;
}

function deterministicDecision(
  text: string,
  title: string,
  spaces: Room[],
  categories: Category[],
): Decision {
  const topic = pickTopic(text);
  const reasoningParts: string[] = [];

  // Space decision.
  let bestSpace: Room | undefined;
  let bestSpaceScore = 0;
  for (const space of spaces) {
    const score = scoreKeywords(text, `${space.name} ${space.description} ${space.zoneType}`);
    if (score > bestSpaceScore) {
      bestSpaceScore = score;
      bestSpace = space;
    }
  }

  let spaceAction: TaxonomyAction;
  let spaceId: string | undefined;
  let spaceName: string | undefined;
  let spaceDescription: string | undefined;
  let spaceZoneType: string | undefined;

  if (bestSpace && bestSpaceScore > 0) {
    spaceAction = "assign";
    spaceId = bestSpace.id;
    spaceName = bestSpace.name;
    spaceDescription = bestSpace.description;
    reasoningParts.push(`Matched space "${bestSpace.name}" by keyword overlap.`);
  } else {
    spaceAction = "create";
    spaceName = topic ? topic.spaceName : deriveSpaceNameFromTitle(title);
    spaceDescription = topic?.spaceDescription ?? createSpaceDescription(spaceName);
    spaceZoneType = "indoor";
    reasoningParts.push(`No existing space matched, so a new space "${spaceName}" is suggested.`);
  }

  // Category decision.
  let categoryAction: TaxonomyAction;
  let categoryId: string | undefined;
  let categoryName: string | undefined;
  let categoryDescription: string | undefined;
  let categoryColor: string | undefined;
  let categoryIcon: string | undefined;

  if (topic) {
    const exact = categories.find(
      (category) => category.slug === topic.categorySlug || findCategoryNameMatch(category.name, topic.categoryName),
    );
    if (exact) {
      categoryAction = "assign";
      categoryId = exact.id;
      categoryName = exact.name;
      categoryDescription = exact.description;
      reasoningParts.push(`Matched topic "${topic.key}" to category "${exact.name}".`);
    } else {
      categoryAction = "create";
      categoryName = topic.categoryName;
      categoryDescription = createCategoryDescription(topic.categoryName);
      categoryColor = topic.categoryColor;
      categoryIcon = topic.categoryIcon;
      reasoningParts.push(`Topic "${topic.key}" has no dedicated category yet, so one is suggested.`);
    }
  } else {
    let bestCategory: Category | undefined;
    let bestCategoryScore = 0;
    for (const category of categories) {
      const score = scoreKeywords(text, `${category.name} ${category.description}`);
      if (score > bestCategoryScore) {
        bestCategoryScore = score;
        bestCategory = category;
      }
    }
    if (bestCategory && bestCategoryScore > 0) {
      categoryAction = "assign";
      categoryId = bestCategory.id;
      categoryName = bestCategory.name;
      categoryDescription = bestCategory.description;
      reasoningParts.push(`Matched category "${bestCategory.name}" by keyword overlap.`);
    } else {
      categoryAction = "create";
      categoryName = deriveTopicNameFromTitle(title);
      categoryDescription = createCategoryDescription(categoryName);
      reasoningParts.push(`No category matched, so a new category "${categoryName}" is suggested.`);
    }
  }

  return {
    spaceAction,
    spaceId,
    spaceName,
    spaceDescription,
    spaceZoneType,
    categoryAction,
    categoryId,
    categoryName,
    categoryDescription,
    categoryColor,
    categoryIcon,
    reasoning: reasoningParts.join(" "),
  };
}

function findCategoryNameMatch(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return normalize(left) === normalize(right);
}

// ---------------------------------------------------------------------------
// Public API: categories & logs
// ---------------------------------------------------------------------------

export function listCategories(): Category[] {
  const db = ensureCuratorSchema();
  const rows = db
    .prepare("SELECT * FROM categories ORDER BY name ASC")
    .all() as CategoryRow[];
  return rows.map(mapCategory);
}

export function listCuratorLogs(limit = 100): CuratorAction[] {
  const db = ensureCuratorSchema();
  const parsed = Number.isFinite(limit) ? Math.floor(limit) : 100;
  const safeLimit = Math.max(1, Math.min(500, parsed));
  const rows = db
    .prepare(
      `SELECT * FROM curator_actions
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`,
    )
    .all(safeLimit) as ActionRow[];
  return rows.map(mapAction);
}

// ---------------------------------------------------------------------------
// Public API: classify & curate a post
// ---------------------------------------------------------------------------

export async function classifyAndCuratePost(
  input: ClassifyPostInput,
): Promise<ClassifyPostResult> {
  const db = ensureCuratorSchema();
  const title = input.title.trim();
  const summary = input.summary?.trim() ?? "";
  const content = input.content.trim();
  const text = [title, summary, content].filter(Boolean).join("\n");
  const apply = input.apply === true;

  const spaces = listRooms();
  const categories = listCategories();

  const { decision, modelUsed, engine } = await decideClassification(
    text,
    title,
    spaces,
    categories,
  );

  const actions: CuratorAction[] = [];
  let mutated = false;
  let spaceSummary: SpaceSummary;

  // Resolve / apply space.
  if (decision.spaceAction === "create") {
    const name =
      decision.spaceName?.trim() || deriveSpaceNameFromTitle(title);
    const description =
      decision.spaceDescription?.trim() || createSpaceDescription(name);
    const zoneType = decision.spaceZoneType?.trim() || "indoor";
    const id = uniqueRoomId(db, name);
    if (apply) {
      const room = createRoom({
        id,
        name,
        description,
        zoneType,
        color: "#d97706",
      });
      spaceSummary = spaceToSummary(room);
      actions.push(
        logAction(
          db,
          "create_space",
          "space",
          room.id,
          room.name,
          `Created space "${room.name}" because no existing space matched the post.`,
          modelUsed,
        ),
      );
      mutated = true;
    } else {
      spaceSummary = { id, name, description, zoneType, color: "#d97706" };
    }
  } else {
    const existing = findSpace(spaces, decision.spaceId, decision.spaceName);
    if (!existing) {
      // Extreme edge case: no spaces exist; create a default one on apply.
      const name = decision.spaceName?.trim() || deriveSpaceNameFromTitle(title);
      const description =
        decision.spaceDescription?.trim() || createSpaceDescription(name);
      const id = uniqueRoomId(db, name);
      if (apply) {
        const room = createRoom({ id, name, description, zoneType: "indoor", color: "#686868" });
        spaceSummary = spaceToSummary(room);
        actions.push(
          logAction(
            db,
            "create_space",
            "space",
            room.id,
            room.name,
            `Created fallback space "${room.name}".`,
            modelUsed,
          ),
        );
        mutated = true;
      } else {
        spaceSummary = { id, name, description, zoneType: "indoor", color: "#686868" };
      }
    } else if (decision.spaceAction === "edit") {
      const nextName = decision.spaceName?.trim() || existing.name;
      const nextDescription = decision.spaceDescription?.trim() || existing.description;
      const nextZoneType = decision.spaceZoneType?.trim() || existing.zoneType;
      const changed =
        nextName !== existing.name ||
        nextDescription !== existing.description ||
        nextZoneType !== existing.zoneType;
      if (apply && changed) {
        const updated =
          updateRoom(existing.id, {
            name: nextName,
            description: nextDescription,
            zoneType: nextZoneType,
          }) ?? existing;
        spaceSummary = spaceToSummary(updated);
        actions.push(
          logAction(
            db,
            "edit_space",
            "space",
            updated.id,
            updated.name,
            decision.reasoning || `Updated space "${updated.name}".`,
            modelUsed,
          ),
        );
        mutated = true;
      } else {
        spaceSummary = spaceToSummary(existing);
        if (!apply) {
          spaceSummary = {
            ...spaceSummary,
            name: nextName,
            description: nextDescription,
            zoneType: nextZoneType,
          };
        }
      }
    } else {
      spaceSummary = spaceToSummary(existing);
    }
  }

  // Resolve / apply category.
  let categorySummary: CategorySummary;

  if (decision.categoryAction === "create") {
    const name =
      decision.categoryName?.trim() || deriveTopicNameFromTitle(title);
    const description =
      decision.categoryDescription?.trim() || createCategoryDescription(name);
    if (apply) {
      const category = insertCategoryRow(db, {
        name,
        description,
        spaceId: spaceSummary.id,
        color: decision.categoryColor,
        icon: decision.categoryIcon,
      });
      categorySummary = categoryToSummary(category);
      actions.push(
        logAction(
          db,
          "create_category",
          "category",
          category.id,
          category.name,
          `Created category "${category.name}" for the post topic.`,
          modelUsed,
        ),
      );
      mutated = true;
    } else {
      categorySummary = {
        id: uniqueCategoryId(db, name),
        name,
        slug: uniqueCategorySlug(db, name),
        description,
        spaceId: spaceSummary.id,
        color: decision.categoryColor?.trim() || "#d97706",
        icon: decision.categoryIcon?.trim() || "folder",
      };
    }
  } else {
    const existing = findCategory(categories, decision.categoryId, decision.categoryName);
    if (!existing) {
      const name =
        decision.categoryName?.trim() || deriveTopicNameFromTitle(title);
      const description =
        decision.categoryDescription?.trim() || createCategoryDescription(name);
      if (apply) {
        const category = insertCategoryRow(db, {
          name,
          description,
          spaceId: spaceSummary.id,
          color: decision.categoryColor,
          icon: decision.categoryIcon,
        });
        categorySummary = categoryToSummary(category);
        actions.push(
          logAction(
            db,
            "create_category",
            "category",
            category.id,
            category.name,
            `Created fallback category "${category.name}".`,
            modelUsed,
          ),
        );
        mutated = true;
      } else {
        categorySummary = {
          id: uniqueCategoryId(db, name),
          name,
          slug: uniqueCategorySlug(db, name),
          description,
          spaceId: spaceSummary.id,
          color: decision.categoryColor?.trim() || "#d97706",
          icon: decision.categoryIcon?.trim() || "folder",
        };
      }
    } else if (decision.categoryAction === "edit") {
      const nextName = decision.categoryName?.trim() || existing.name;
      const nextDescription =
        decision.categoryDescription?.trim() || existing.description;
      const nextColor = decision.categoryColor?.trim() || existing.color;
      const nextIcon = decision.categoryIcon?.trim() || existing.icon;
      const changed =
        nextName !== existing.name ||
        nextDescription !== existing.description ||
        nextColor !== existing.color ||
        nextIcon !== existing.icon;
      if (apply && changed) {
        const nextSlug =
          nextName !== existing.name ? uniqueCategorySlug(db, nextName) : existing.slug;
        const updatedAt = nowIso();
        db.prepare(
          `UPDATE categories SET
             name = ?, slug = ?, description = ?, color = ?, icon = ?, updated_at = ?
           WHERE id = ?`,
        ).run(nextName, nextSlug, nextDescription, nextColor, nextIcon, updatedAt, existing.id);
        const updated: Category = {
          ...existing,
          name: nextName,
          slug: nextSlug,
          description: nextDescription,
          color: nextColor,
          icon: nextIcon,
          updatedAt,
        };
        syncCategoryRow(db, updated.id);
        categorySummary = categoryToSummary(updated);
        actions.push(
          logAction(
            db,
            "edit_category",
            "category",
            updated.id,
            updated.name,
            decision.reasoning || `Updated category "${updated.name}".`,
            modelUsed,
          ),
        );
        mutated = true;
      } else {
        categorySummary = categoryToSummary(existing);
        if (!apply) {
          categorySummary = {
            ...categorySummary,
            name: nextName,
            description: nextDescription,
            color: nextColor,
            icon: nextIcon,
          };
        }
      }
    } else {
      categorySummary = categoryToSummary(existing);
    }
  }

  // Assign the post when a slug is supplied.
  if (input.postSlug) {
    const page = getWikiPageBySlug(input.postSlug);
    if (page) {
      const row = db
        .prepare("SELECT category_id, room_id FROM wiki_pages WHERE id = ?")
        .get(page.id) as { category_id: string | null; room_id: string | null } | undefined;
      const categoryChanged = row?.category_id !== categorySummary.id;
      const roomChanged = row?.room_id !== spaceSummary.id;
      if (apply && (categoryChanged || roomChanged)) {
        db.prepare(
          `UPDATE wiki_pages SET category_id = ?, room_id = ?, updated_at = ? WHERE id = ?`,
        ).run(categorySummary.id, spaceSummary.id, nowIso(), page.id);
        syncWikiPageRow(db, page.id);
        actions.push(
          logAction(
            db,
            "assign_post",
            "post",
            page.id,
            page.title,
            `Filed "${page.title}" under category "${categorySummary.name}" in space "${spaceSummary.name}".`,
            modelUsed,
          ),
        );
        mutated = true;
      }
    }
  }

  return {
    space: spaceSummary,
    category: categorySummary,
    spaceAction: decision.spaceAction,
    categoryAction: decision.categoryAction,
    reasoning: decision.reasoning,
    modelUsed,
    engine,
    applied: apply && mutated,
    actions,
  };
}

// ---------------------------------------------------------------------------
// Public API: organize taxonomy
// ---------------------------------------------------------------------------

function normalizeTaxonomyText(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function singularize(token: string): string {
  if (token.length > 3 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("ses")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

function taxonomyTokens(value: string): Set<string> {
  const tokens = normalizeTaxonomyText(value)
    .split(/\s+/)
    .filter((token) => token.length > 0 && !TAXONOMY_STOPWORDS.has(token))
    .map(singularize);
  return new Set(tokens);
}

function isDuplicateCategory(a: Category, b: Category): boolean {
  if (normalizeTaxonomyText(a.name) === normalizeTaxonomyText(b.name)) return true;
  if (a.slug === b.slug) return true;
  const ta = taxonomyTokens(a.name);
  const tb = taxonomyTokens(b.name);
  if (ta.size === 0 || tb.size === 0) return false;

  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  let overlap = 0;
  for (const token of small) {
    if (large.has(token)) overlap += 1;
  }
  if (overlap === 0) return false;
  if (overlap === small.size) return true;
  const union = ta.size + tb.size - overlap;
  return overlap / union >= 0.75;
}

function refinedCategoryDescription(name: string): string {
  return `Curated guides, notes, and updates about ${name.replace(/&/g, "and")}.`;
}

function refinedSpaceDescription(name: string): string {
  return `Shared space for ${name} activities, setup notes, and community guidelines.`;
}

function countPostsByCategory(db: Db): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT category_id AS categoryId, COUNT(*) AS count
       FROM wiki_pages
       WHERE category_id IS NOT NULL
       GROUP BY category_id`,
    )
    .all() as Array<{ categoryId: string; count: number }>;
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.categoryId, row.count);
  return counts;
}

export async function organizeTaxonomy(
  input: OrganizeTaxonomyInput = {},
): Promise<OrganizeTaxonomyResult> {
  const db = ensureCuratorSchema();
  const apply = input.apply === true;
  let modelUsed = FALLBACK_MODEL;
  const changes: CuratorActionLog[] = [];

  const spaces = listRooms();
  let workingCategories = listCategories();
  const postCounts = countPostsByCategory(db);
  const now = nowIso();

  // 1. Merge duplicate / redundant categories.
  const groups: Category[][] = [];
  for (const category of workingCategories) {
    let placed = false;
    for (const group of groups) {
      if (group.some((member) => isDuplicateCategory(member, category))) {
        group.push(category);
        placed = true;
        break;
      }
    }
    if (!placed) groups.push([category]);
  }

  const removedCategoryIds = new Set<string>();
  for (const group of groups) {
    if (group.length < 2) continue;
    const ordered = [...group].sort((a, b) => {
      const createdCompare = a.createdAt.localeCompare(b.createdAt);
      if (createdCompare !== 0) return createdCompare;
      const tokenDiff = taxonomyTokens(b.name).size - taxonomyTokens(a.name).size;
      if (tokenDiff !== 0) return tokenDiff;
      const countDiff = (postCounts.get(b.id) ?? 0) - (postCounts.get(a.id) ?? 0);
      if (countDiff !== 0) return countDiff;
      return a.id.localeCompare(b.id);
    });
    const canonical = ordered[0];
    for (const duplicate of ordered.slice(1)) {
      const reasoning = `Merged duplicate category "${duplicate.name}" into "${canonical.name}".`;
      if (apply) {
        const affectedRows = db
          .prepare("SELECT id FROM wiki_pages WHERE category_id = ?")
          .all(duplicate.id) as Array<{ id: string }>;
        db.prepare(
          `UPDATE wiki_pages SET category_id = ?, updated_at = ? WHERE category_id = ?`,
        ).run(canonical.id, now, duplicate.id);
        db.prepare("DELETE FROM categories WHERE id = ?").run(duplicate.id);
        for (const row of affectedRows) {
          syncWikiPageRow(db, row.id);
        }
        if (isPostgresEnabled()) {
          deleteTableRowFromPg("categories", duplicate.id);
        }
        logAction(
          db,
          "merge_category",
          "category",
          duplicate.id,
          duplicate.name,
          reasoning,
          modelUsed,
        );
      }
      removedCategoryIds.add(duplicate.id);
      changes.push({
        action: "merge_category",
        targetType: "category",
        targetId: duplicate.id,
        targetName: duplicate.name,
        reasoning,
      });
    }
  }
  if (removedCategoryIds.size > 0) {
    workingCategories = workingCategories.filter(
      (category) => !removedCategoryIds.has(category.id),
    );
  }

  // 2. Refine sparse descriptions on categories and spaces.
  for (const category of workingCategories) {
    if (category.description.trim().length >= 12) continue;
    const description = refinedCategoryDescription(category.name);
    const reasoning = `Refined description for category "${category.name}".`;
    if (apply) {
      db.prepare("UPDATE categories SET description = ?, updated_at = ? WHERE id = ?").run(
        description,
        now,
        category.id,
      );
      syncCategoryRow(db, category.id);
      logAction(
        db,
        "edit_category",
        "category",
        category.id,
        category.name,
        reasoning,
        modelUsed,
      );
    }
    category.description = description;
    category.updatedAt = now;
    changes.push({
      action: "edit_category",
      targetType: "category",
      targetId: category.id,
      targetName: category.name,
      reasoning,
    });
  }

  for (const space of spaces) {
    if (space.description.trim().length >= 12) continue;
    const description = refinedSpaceDescription(space.name);
    const reasoning = `Refined description for space "${space.name}".`;
    if (apply) {
      updateRoom(space.id, { description });
      logAction(db, "edit_space", "space", space.id, space.name, reasoning, modelUsed);
    }
    space.description = description;
    changes.push({
      action: "edit_space",
      targetType: "space",
      targetId: space.id,
      targetName: space.name,
      reasoning,
    });
  }

  // 3. Assign uncategorized posts using the deterministic classifier.
  const pages = db
    .prepare(
      `SELECT id, slug, title, summary, markdown_body, room_id, category_id
       FROM wiki_pages
       ORDER BY updated_at ASC, id ASC`,
    )
    .all() as AuditPageRow[];
  const knownCategoryIds = new Set(workingCategories.map((category) => category.id));

  for (const page of pages) {
    if (page.category_id && knownCategoryIds.has(page.category_id)) continue;

    const text = [page.title, page.summary, page.markdown_body].filter(Boolean).join("\n");
    const outcome = await decideClassification(text, page.title, spaces, workingCategories);
    const decision = outcome.decision;
    if (outcome.engine !== "heuristic") modelUsed = outcome.modelUsed;
    const existingRoom = page.room_id;
    let targetRoomId = existingRoom;
    if (!existingRoom && decision.spaceAction === "assign" && decision.spaceId) {
      targetRoomId = decision.spaceId;
    }

    let targetCategory: CategorySummary | null = null;
    if (decision.categoryAction === "create") {
      const name = decision.categoryName?.trim() || deriveTopicNameFromTitle(page.title);
      const description =
        decision.categoryDescription?.trim() || createCategoryDescription(name);
      if (apply) {
        const created = insertCategoryRow(db, {
          name,
          description,
          spaceId: targetRoomId,
          color: decision.categoryColor,
          icon: decision.categoryIcon,
        });
        targetCategory = categoryToSummary(created);
        workingCategories.push(created);
        knownCategoryIds.add(created.id);
        const createReasoning = `Created category "${created.name}" while filing post "${page.title}".`;
        logAction(
          db,
          "create_category",
          "category",
          created.id,
          created.name,
          createReasoning,
          modelUsed,
        );
        changes.push({
          action: "create_category",
          targetType: "category",
          targetId: created.id,
          targetName: created.name,
          reasoning: createReasoning,
        });
      } else {
        const preview: CategorySummary = {
          id: uniqueCategoryId(db, name),
          name,
          slug: uniqueCategorySlug(db, name),
          description,
          spaceId: targetRoomId,
          color: decision.categoryColor?.trim() || "#d97706",
          icon: decision.categoryIcon?.trim() || "folder",
        };
        targetCategory = preview;
      }
    } else {
      const existing = findCategory(workingCategories, decision.categoryId, decision.categoryName);
      if (existing) targetCategory = categoryToSummary(existing);
    }

    if (!targetCategory) continue;

    const reasoning = `Assigned uncategorized post "${page.title}" to category "${targetCategory.name}".`;
    if (apply) {
      db.prepare(
        `UPDATE wiki_pages
         SET category_id = ?, room_id = ?, updated_at = ?
         WHERE id = ?`,
      ).run(targetCategory.id, targetRoomId, now, page.id);
      syncWikiPageRow(db, page.id);
      logAction(db, "assign_post", "post", page.id, page.title, reasoning, modelUsed);
    }
    changes.push({
      action: "assign_post",
      targetType: "post",
      targetId: page.id,
      targetName: page.title,
      reasoning,
    });
  }

  const mergedCount = changes.filter((change) => change.action === "merge_category").length;
  const refinedCount = changes.filter(
    (change) => change.action === "edit_category" || change.action === "edit_space",
  ).length;
  const assignedCount = changes.filter((change) => change.action === "assign_post").length;
  const createdCount = changes.filter((change) => change.action === "create_category").length;

  const parts: string[] = [];
  if (mergedCount > 0) {
    parts.push(`merged ${mergedCount} duplicate categor${mergedCount === 1 ? "y" : "ies"}`);
  }
  if (refinedCount > 0) {
    parts.push(`refined ${refinedCount} description${refinedCount === 1 ? "" : "s"}`);
  }
  if (createdCount > 0) {
    parts.push(`created ${createdCount} categor${createdCount === 1 ? "y" : "ies"}`);
  }
  if (assignedCount > 0) {
    parts.push(`assigned ${assignedCount} post${assignedCount === 1 ? "" : "s"}`);
  }
  const summary =
    parts.length > 0
      ? `Taxonomy audit: ${parts.join(", ")}.`
      : "Taxonomy audit: no changes needed.";

  return {
    summary,
    changes,
    modelUsed,
    applied: apply && changes.length > 0,
  };
}
