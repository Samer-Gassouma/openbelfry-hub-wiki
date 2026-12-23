import type {
  EntryType,
  Room,
  WikiHighlight,
  WikiMedia,
  WikiPage,
  WikiRevision,
} from "./db";
import type { HubRole } from "./types";

export interface CategoryMeta {
  label: string;
  color: string;
}

export const CATEGORY_META: Record<string, CategoryMeta> = {
  space: { label: "Space", color: "#2563eb" },
  equipment: { label: "Equipment", color: "#2563eb" },
  "activity-inside": { label: "Activity", color: "#2563eb" },
  "activity-outside": { label: "Activity", color: "#2563eb" },
  rule: { label: "House Rule", color: "#2563eb" },
  guide: { label: "Guide", color: "#2563eb" },
  general: { label: "General", color: "#2563eb" },
};

export interface CategoryGroupDef {
  key: string;
  label: string;
  categories: string[];
}

/** Sidebar / directory grouping for wiki pages. */
export const CATEGORY_GROUPS: CategoryGroupDef[] = [
  { key: "guides", label: "Guides", categories: ["guide", "general"] },
  { key: "spaces", label: "Spaces", categories: ["space"] },
  { key: "equipment", label: "Equipment", categories: ["equipment"] },
  {
    key: "activities",
    label: "Activities",
    categories: ["activity-inside", "activity-outside"],
  },
  { key: "rules", label: "House Rules", categories: ["rule"] },
];

export function categoryGroupKey(category: string): string {
  for (const group of CATEGORY_GROUPS) {
    if (group.categories.includes(category)) return group.key;
  }
  return "guides";
}

export interface PageGroup {
  key: string;
  label: string;
  pages: WikiPage[];
}

/** Groups pages into the standard wiki categories, sorted by page title. */
export function groupPagesByCategory(pages: WikiPage[]): PageGroup[] {
  const groups = CATEGORY_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    pages: [] as WikiPage[],
  }));
  const byKey = new Map(groups.map((group) => [group.key, group]));
  for (const page of pages) {
    byKey.get(categoryGroupKey(page.category))?.pages.push(page);
  }
  return groups
    .map((group) => ({
      ...group,
      pages: [...group.pages].sort((a, b) => a.title.localeCompare(b.title)),
    }))
    .filter((group) => group.pages.length > 0);
}

/** Human-readable access label for a page's required role. */
export function accessLabel(role: HubRole): string {
  switch (role) {
    case "viewer":
      return "Open to all";
    case "member":
      return "Members";
    case "host":
      return "Host approval";
    case "admin":
      return "Admins";
    default:
      return "Open to all";
  }
}

export function roleLabel(role: HubRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export function roomNameForPage(page: WikiPage, rooms: Room[]): string {
  const room = rooms.find((entry) => entry.id === page.roomId);
  if (room) return room.name;
  if (page.locationMode === "outdoor") return "Outdoor";
  return "Unassigned space";
}

export interface CategoryOption {
  value: string;
  label: string;
}

/** Pills shown above the wiki directory on the home explorer. */
export const CATEGORY_FILTERS: CategoryOption[] = [
  { value: "all", label: "All" },
  { value: "space", label: "Space" },
  { value: "equipment", label: "Equipment" },
  { value: "activity-inside", label: "Activity · Inside" },
  { value: "activity-outside", label: "Activity · Outside" },
  { value: "rule", label: "Rule" },
  { value: "guide", label: "Guide" },
];

/** Categories offered in the wiki editors (includes the AI fallback category). */
export const CATEGORY_OPTIONS: CategoryOption[] = [
  ...CATEGORY_FILTERS.filter((option) => option.value !== "all"),
  { value: "general", label: "General" },
];

export const ROLE_META: Record<HubRole, { label: string; description: string }> = {
  viewer: { label: "Viewer", description: "Anyone can read this guide." },
  member: { label: "Member", description: "Members and above should read before visiting." },
  editor: { label: "Editor", description: "Editors can create and edit posts, spaces, and inventory." },
  host: { label: "Host", description: "Hosts and admins manage this space." },
  admin: { label: "Admin", description: "Admins only." },
};

export const ROLE_OPTIONS: HubRole[] = ["viewer", "member", "editor", "host", "admin"];

export function categoryLabel(category: string): string {
  return CATEGORY_META[category]?.label ?? category.replace(/[-_]+/g, " ");
}

export function categoryColor(category: string): string {
  return CATEGORY_META[category]?.color ?? "#94a3b8";
}

export function categoryClass(category: string): string {
  const slug = category.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `cat-${slug}`;
}

export function roleClass(role: HubRole): string {
  return `role-${role}`;
}

export function isVideoMedia(media: WikiMedia): boolean {
  const type = (media.type ?? "").toLowerCase();
  if (type.startsWith("video")) return true;
  if (type.startsWith("image")) return false;
  return /\.(mp4|webm|mov|m4v|mkv|ogv)(\?|$)/i.test(media.url);
}

export function isImageMedia(media: WikiMedia): boolean {
  const type = (media.type ?? "").toLowerCase();
  if (type.startsWith("image")) return true;
  if (type.startsWith("video")) return false;
  return /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(media.url);
}

export function getVideoUrl(media: WikiMedia[]): string | null {
  const video = media.find(isVideoMedia);
  return video?.url ?? null;
}

export function formatTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins >= 60) {
    const hours = Math.floor(mins / 60);
    return `${hours}:${String(mins % 60).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Deterministic UTC date formatter (avoids server/client locale hydration drift). */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Deterministic UTC date+time formatter for revision history rows. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm} UTC`;
}

export function formatCoord(value: number | null | undefined, digits = 5): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

export function locationLabel(page: WikiPage, room: Room | null | undefined): string {
  if (page.locationMode === "outdoor" && page.lat !== null && page.lng !== null) {
    return `Outdoor · ${page.lat.toFixed(4)}, ${page.lng.toFixed(4)}`;
  }
  if (room) return room.zoneType === "outdoor" ? `${room.name} (outdoor)` : room.name;
  return page.locationMode === "outdoor" ? "Outdoor" : "Unassigned room";
}

export function isOutdoorPage(page: WikiPage, room?: Room | null): boolean {
  return page.locationMode === "outdoor" || room?.zoneType === "outdoor";
}

export interface SessionUser {
  id?: string;
  pubkey?: string;
  npub?: string;
  nip05?: string | null;
  email: string | null;
  name?: string;
  avatarUrl?: string | null;
  authProvider?: string | null;
  role?: HubRole;
  approved?: boolean;
  lastSeenAt?: string;
  createdAt?: string;
  updatedAt?: string;
  member?: boolean;
  steward?: boolean;
  hubRole?: HubRole | null;
  authMode?: "belfry" | "demo";
  profile?: {
    name?: string | null;
    displayName?: string | null;
    picture?: string | null;
    nip05?: string | null;
    about?: string | null;
  } | null;
}

export interface SessionResponse {
  authenticated: boolean;
  session?: {
    pubkey: string;
    mode: "belfry" | "demo";
    email: string | null;
    [key: string]: unknown;
  } | null;
  role: HubRole;
  approved?: boolean;
  canEdit: boolean;
  canManageRooms: boolean;
  canManageUsers?: boolean;
  authProvider?: string | null;
  user: SessionUser | null;
  belfryOrigin: string;
  demoEnabled: boolean;
}

export interface SearchResultItem extends WikiPage {
  score: number;
}

export interface SearchResponse {
  query: string;
  source: "qdrant" | "sqlite-fallback";
  count: number;
  results: SearchResultItem[];
}

export interface VideoAnalyzeResponse {
  aiMode: "gemini" | "fallback";
  notice: string | null;
  title: string;
  summary: string;
  category: string;
  room_id: string | null;
  location_mode: "indoor" | "outdoor";
  markdown_body: string;
  rules: string[];
  required_role: HubRole;
  highlights: WikiHighlight[];
  video_url: string;
  video_filename: string;
  duration_sec: number | null;
  sensors: { lat?: number; lng?: number; altitude?: number; heading?: number };
  gps: { lat: number; lng: number } | null;
}

export interface RevisionsResponse {
  page_id: string;
  slug: string;
  revisions: WikiRevision[];
}

export interface RelatedMatchSummary {
  slug: string;
  title: string;
  category: string;
  entryType: EntryType;
  summary: string;
  score: number;
  matchReason: string;
}

export interface RelatedResponse {
  matches: RelatedMatchSummary[];
  suggestedAction: "thread" | "link" | "new";
  source: "qdrant" | "sqlite-fallback";
}

export interface RelatedPageMeta {
  slug: string;
  title: string;
  category: string;
  summary: string;
  entryType: EntryType;
}

export interface MediaAnalyzeDraft {
  title: string;
  summary: string;
  content_markdown: string;
  category: string;
  room_id: string | null;
  required_role: HubRole;
  rules: string[];
  entry_type_suggestion: EntryType;
  video_highlights: WikiHighlight[];
}

export interface MediaAnalyzeResponse {
  ok: boolean;
  mode: "video" | "audio";
  mediaUrl: string;
  videoUrl: string | null;
  audioUrl: string | null;
  aiMode: "gemini" | "fallback";
  notice: string;
  draft: MediaAnalyzeDraft;
  relatedMatches: RelatedMatchSummary[];
  suggestedAction: "thread" | "link" | "new";
  relatedSource: "qdrant" | "sqlite-fallback";
}

export interface UploadResponse {
  url: string;
  filename: string;
  mimeType: string;
  size: number;
}

export function displayNameForUser(user: SessionUser | null | undefined): string {
  if (!user) return "Guest";
  const name = user.profile?.displayName || user.profile?.name || user.name;
  if (name && name.trim()) return name.trim();
  if (user.nip05) return user.nip05;
  if (user.email) return user.email;
  return (user.npub ?? user.pubkey ?? user.id ?? "Guest").slice(0, 16);
}
