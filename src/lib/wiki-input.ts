import {
  parseRequiredRole,
  pickField,
  slugify,
  toFiniteNumber,
  toNullableNumber,
  toStringArray,
  toTrimmedString,
} from "./api-helpers";
import { getRoom, isEntryType, type EntryType, type LocationMode, type WikiHighlight, type WikiMedia, type WikiPageInput } from "./db";
import type { HubRole } from "./types";

export interface ParsedWikiFields {
  slug?: string;
  title?: string;
  summary?: string;
  markdownBody?: string;
  category?: string;
  categoryId?: string | null;
  status?: string;
  entryType?: EntryType;
  parentSlug?: string | null;
  relatedSlugs?: string[];
  videoUrl?: string | null;
  audioUrl?: string | null;
  roomId?: string | null;
  locationMode?: LocationMode;
  lat?: number | null;
  lng?: number | null;
  altitude?: number | null;
  heading?: number | null;
  pinX?: number;
  pinY?: number;
  pinZ?: number;
  requiredRole?: HubRole;
  stewardContact?: string;
  rules?: string[];
  media?: WikiMedia[];
  highlights?: WikiHighlight[];
  videoHighlights?: WikiHighlight[];
}

export interface WikiBodyParseResult {
  fields: ParsedWikiFields;
  error?: string;
}

export function parseHighlights(value: unknown): WikiHighlight[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: WikiHighlight[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const start = toFiniteNumber(pickField(record, "start_sec", "startSec", "start")) ?? 0;
    const end = toFiniteNumber(pickField(record, "end_sec", "endSec", "end")) ?? start;
    const label = toTrimmedString(record.label)?.trim() || "Highlight";
    const note = toTrimmedString(record.note);
    const boxRaw = pickField(record, "box_2d", "box2d");
    const box = Array.isArray(boxRaw)
      ? boxRaw.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
      : [];
    const normalizedBox =
      box.length === 4
        ? box.map((value) => Math.min(1000, Math.max(0, value)))
        : null;
    const thumbnail = toTrimmedString(pickField(record, "thumbnail_url", "thumbnailUrl"))?.trim();
    result.push({
      start_sec: Math.max(0, start),
      end_sec: Math.max(start, end),
      label,
      ...(note !== undefined ? { note } : {}),
      ...(normalizedBox ? { box_2d: normalizedBox } : {}),
      ...(thumbnail ? { thumbnail_url: thumbnail } : {}),
    });
  }
  return result;
}

function parseMedia(value: unknown): WikiMedia[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: WikiMedia[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const url = toTrimmedString(record.url)?.trim();
    if (!url) continue;
    const type = toTrimmedString(record.type)?.trim();
    const alt = toTrimmedString(record.alt)?.trim();
    const caption = toTrimmedString(record.caption)?.trim();
    result.push({
      url,
      ...(type ? { type } : {}),
      ...(alt ? { alt } : {}),
      ...(caption ? { caption } : {}),
    });
  }
  return result;
}

/**
 * Parses a JSON request body into wiki page fields. Only fields present in the
 * body are returned; validation errors are reported via `error`.
 */
export function parseWikiBody(body: Record<string, unknown>): WikiBodyParseResult {
  const fields: ParsedWikiFields = {};

  const title = toTrimmedString(body.title);
  if (title !== undefined) {
    if (!title.trim()) return { fields, error: "Title cannot be empty." };
    fields.title = title.trim();
  }

  const slugRaw = toTrimmedString(body.slug);
  if (slugRaw !== undefined) {
    const slug = slugify(slugRaw);
    if (!slug) return { fields, error: "Invalid slug." };
    fields.slug = slug;
  }

  const summary = toTrimmedString(body.summary);
  if (summary !== undefined) fields.summary = summary;

  const markdownBody = toTrimmedString(pickField(body, "markdownBody", "markdown_body"));
  if (markdownBody !== undefined) fields.markdownBody = markdownBody;

  const category = toTrimmedString(body.category);
  if (category !== undefined) {
    if (!category.trim()) return { fields, error: "Category cannot be empty." };
    fields.category = category.trim();
  }

  const categoryIdRaw = pickField(body, "categoryId", "category_id");
  if (categoryIdRaw !== undefined) {
    if (categoryIdRaw === null || categoryIdRaw === "") {
      fields.categoryId = null;
    } else if (typeof categoryIdRaw === "string") {
      fields.categoryId = categoryIdRaw.trim() || null;
    } else {
      return { fields, error: "category_id must be a string or null." };
    }
  }

  const status = toTrimmedString(body.status);
  if (status !== undefined && status.trim()) fields.status = status.trim();

  const entryTypeRaw = pickField(body, "entryType", "entry_type");
  if (entryTypeRaw !== undefined) {
    if (!isEntryType(entryTypeRaw)) {
      return { fields, error: 'entry_type must be one of: post, wiki, blog, thread.' };
    }
    fields.entryType = entryTypeRaw;
  }

  const parentSlugRaw = pickField(body, "parentSlug", "parent_slug");
  if (parentSlugRaw !== undefined) {
    if (parentSlugRaw === null || parentSlugRaw === "") {
      fields.parentSlug = null;
    } else if (typeof parentSlugRaw === "string") {
      const trimmed = parentSlugRaw.trim();
      fields.parentSlug = trimmed ? slugify(trimmed) : null;
    } else {
      return { fields, error: "parent_slug must be a string or null." };
    }
  }

  const relatedSlugsRaw = pickField(body, "relatedSlugs", "related_slugs");
  if (relatedSlugsRaw !== undefined) {
    let list: unknown = relatedSlugsRaw;
    if (typeof relatedSlugsRaw === "string") {
      try {
        list = JSON.parse(relatedSlugsRaw);
      } catch {
        return { fields, error: "related_slugs must be an array of slugs." };
      }
    }
    if (!Array.isArray(list)) {
      return { fields, error: "related_slugs must be an array of slugs." };
    }
    const seen = new Set<string>();
    const relatedSlugs: string[] = [];
    for (const item of list) {
      if (typeof item !== "string" || !item.trim()) continue;
      const slug = slugify(item);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      relatedSlugs.push(slug);
    }
    fields.relatedSlugs = relatedSlugs;
  }

  for (const [keys, target] of [
    [["videoUrl", "video_url"], "videoUrl"],
    [["audioUrl", "audio_url"], "audioUrl"],
  ] as const) {
    const raw = pickField(body, ...keys);
    if (raw === undefined) continue;
    if (raw === null || raw === "") {
      fields[target] = null;
    } else if (typeof raw === "string") {
      fields[target] = raw.trim() || null;
    } else {
      return { fields, error: `${target} must be a string or null.` };
    }
  }

  const roomRaw = pickField(body, "roomId", "room_id");
  if (roomRaw !== undefined) {
    if (roomRaw === null || roomRaw === "") {
      fields.roomId = null;
    } else if (typeof roomRaw === "string") {
      const roomId = roomRaw.trim();
      if (!getRoom(roomId)) {
        return { fields, error: `Unknown room_id "${roomId}".` };
      }
      fields.roomId = roomId;
    } else {
      return { fields, error: "room_id must be a string or null." };
    }
  }

  const locationMode = toTrimmedString(pickField(body, "locationMode", "location_mode"));
  if (locationMode !== undefined) {
    if (locationMode !== "indoor" && locationMode !== "outdoor") {
      return { fields, error: 'location_mode must be "indoor" or "outdoor".' };
    }
    fields.locationMode = locationMode;
  }

  for (const [keys, target] of [
    [["lat"], "lat"],
    [["lng"], "lng"],
    [["altitude"], "altitude"],
    [["heading"], "heading"],
  ] as const) {
    const raw = pickField(body, ...keys);
    if (raw === undefined) continue;
    const parsed = toNullableNumber(raw);
    if (parsed === undefined) return { fields, error: `${target} must be a number or null.` };
    fields[target] = parsed as never;
  }

  for (const [keys, target] of [
    [["pinX", "pin_x"], "pinX"],
    [["pinY", "pin_y"], "pinY"],
    [["pinZ", "pin_z"], "pinZ"],
  ] as const) {
    const raw = pickField(body, ...keys);
    if (raw === undefined) continue;
    const parsed = toFiniteNumber(raw);
    if (parsed === undefined) return { fields, error: `${target} must be a number.` };
    fields[target] = parsed;
  }

  const roleRaw = pickField(body, "requiredRole", "required_role");
  if (roleRaw !== undefined) {
    const role = parseRequiredRole(roleRaw);
    if (!role) {
      return { fields, error: "required_role must be one of: viewer, member, host, admin." };
    }
    fields.requiredRole = role;
  }

  const stewardContact = toTrimmedString(pickField(body, "stewardContact", "steward_contact"));
  if (stewardContact !== undefined) fields.stewardContact = stewardContact;

  const rulesRaw = body.rules;
  if (rulesRaw !== undefined) {
    if (!Array.isArray(rulesRaw)) return { fields, error: "rules must be an array." };
    fields.rules = toStringArray(rulesRaw) ?? [];
  }

  const mediaRaw = body.media;
  if (mediaRaw !== undefined) {
    if (!Array.isArray(mediaRaw)) return { fields, error: "media must be an array." };
    fields.media = parseMedia(mediaRaw) ?? [];
  }

  const highlightsRaw = pickField(body, "highlights");
  if (highlightsRaw !== undefined) {
    if (!Array.isArray(highlightsRaw)) return { fields, error: "highlights must be an array." };
    fields.highlights = parseHighlights(highlightsRaw) ?? [];
  }

  const videoHighlightsRaw = pickField(body, "videoHighlights", "video_highlights");
  if (videoHighlightsRaw !== undefined) {
    if (!Array.isArray(videoHighlightsRaw)) {
      return { fields, error: "video_highlights must be an array." };
    }
    fields.videoHighlights = parseHighlights(videoHighlightsRaw) ?? [];
  }

  return { fields };
}

export function parsedFieldsToInput(
  fields: ParsedWikiFields,
  author: { pubkey: string; name: string },
): WikiPageInput | null {
  if (!fields.title || !fields.category) return null;
  return {
    ...fields,
    slug: fields.slug ?? slugify(fields.title),
    title: fields.title,
    category: fields.category,
    authorPubkey: author.pubkey,
    authorName: author.name,
  };
}
