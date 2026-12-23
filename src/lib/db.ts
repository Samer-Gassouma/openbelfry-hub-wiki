import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import {
  deleteTableRowFromPg,
  isPostgresEnabled,
  syncTableRowById,
  syncTableRowToPg,
} from "./pg";
import type { HubRole } from "./types";

type Db = InstanceType<typeof Database>;

export type LocationMode = "indoor" | "outdoor";

export type EntryType = "post" | "wiki" | "blog" | "thread";

export const ENTRY_TYPES: readonly EntryType[] = ["post", "wiki", "blog", "thread"] as const;

/** Entry types that represent top-level posts (anything that is not a sub-post thread). */
export const TOP_LEVEL_ENTRY_TYPES: readonly EntryType[] = ["post", "wiki", "blog"] as const;

export function isEntryType(value: unknown): value is EntryType {
  return typeof value === "string" && (ENTRY_TYPES as readonly string[]).includes(value);
}

function normalizeEntryType(value: unknown): EntryType {
  return isEntryType(value) ? value : "post";
}

export interface Room {
  id: string;
  name: string;
  floor: number;
  zoneType: string;
  description: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  color: string;
  scanGlbUrl: string | null;
}

export interface RoomInput {
  id?: string;
  name: string;
  floor?: number;
  zoneType?: string;
  description?: string;
  x?: number;
  y?: number;
  z?: number;
  width?: number;
  depth?: number;
  color?: string;
  scanGlbUrl?: string | null;
}

export interface WikiMedia {
  url: string;
  type?: string;
  alt?: string;
  caption?: string;
}

export interface WikiHighlight {
  start_sec: number;
  end_sec: number;
  label: string;
  note?: string;
  box_2d?: number[] | null;
  thumbnail_url?: string;
}

export interface WikiPage {
  id: string;
  slug: string;
  title: string;
  summary: string;
  markdownBody: string;
  category: string;
  categoryId?: string | null;
  status: string;
  entryType: EntryType;
  parentSlug: string | null;
  relatedSlugs: string[];
  videoUrl: string | null;
  audioUrl: string | null;
  roomId: string | null;
  locationMode: LocationMode;
  lat: number | null;
  lng: number | null;
  altitude: number | null;
  heading: number | null;
  pinX: number;
  pinY: number;
  pinZ: number;
  requiredRole: HubRole;
  stewardContact: string;
  rules: string[];
  media: WikiMedia[];
  highlights: WikiHighlight[];
  videoHighlights: WikiHighlight[];
  authorPubkey: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface WikiPageInput {
  id?: string;
  slug: string;
  title: string;
  summary?: string;
  markdownBody?: string;
  category: string;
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
  authorPubkey?: string;
  authorName?: string;
}

export interface WikiPagePatch extends Partial<Omit<WikiPageInput, "slug" | "id">> {
  slug?: string;
  authorPubkey?: string;
  authorName?: string;
}

export interface WikiRevision {
  id: number;
  pageId: string;
  version: number;
  snapshot: unknown;
  authorPubkey: string;
  authorName: string;
  createdAt: string;
}

export interface WikiPageFilters {
  category?: string;
  categoryId?: string;
  roomId?: string;
  status?: string;
  entryType?: EntryType;
  /** When true, only return top-level posts (entry_type != 'thread'). */
  topLevel?: boolean;
  parentSlug?: string | null;
}

const FALLBACK_DATA_DIR = "/tmp/openbelfry-data";

function prepareDataDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, "uploads"), { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the writable data directory. On Vercel (read-only filesystem) or
 * whenever the configured/default directory is not writable, falls back to
 * `/tmp/openbelfry-data` so serverless lambdas never crash with EROFS.
 */
export function getDataDir(): string {
  const configured = process.env.DATA_DIR?.trim();
  const candidates: string[] = [];
  if (configured) {
    candidates.push(path.resolve(configured));
  } else {
    candidates.push(path.join(process.cwd(), "data"));
  }
  if (process.env.VERCEL === "1") {
    candidates.unshift(FALLBACK_DATA_DIR);
  } else {
    candidates.push(FALLBACK_DATA_DIR);
  }

  for (const candidate of candidates) {
    if (prepareDataDir(candidate)) return candidate;
  }
  // Last resort: return the fallback path without throwing so callers report a
  // clearer downstream error.
  return FALLBACK_DATA_DIR;
}

export function getUploadsDir(): string {
  const dir = path.join(getDataDir(), "uploads");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDbPath(): string {
  return path.join(getDataDir(), "wiki.db");
}

interface DbGlobals {
  __openbelfryWikiDb?: Db;
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

type RoomRow = {
  id: string;
  name: string;
  floor: number;
  zone_type: string;
  description: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  color: string;
  scan_glb_url: string | null;
};

type PageRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  markdown_body: string;
  category: string;
  category_id?: string | null;
  status: string;
  entry_type: string;
  parent_slug: string | null;
  related_slugs: string;
  video_url: string | null;
  audio_url: string | null;
  video_highlights: string;
  room_id: string | null;
  location_mode: string;
  lat: number | null;
  lng: number | null;
  altitude: number | null;
  heading: number | null;
  pin_x: number;
  pin_y: number;
  pin_z: number;
  required_role: string;
  steward_contact: string;
  rules_json: string;
  media_json: string;
  highlights_json: string;
  author_pubkey: string;
  author_name: string;
  created_at: string;
  updated_at: string;
};

type RevisionRow = {
  id: number;
  page_id: string;
  version: number;
  snapshot_json: string;
  author_pubkey: string;
  author_name: string;
  created_at: string;
};

function mapRoom(row: RoomRow): Room {
  return {
    id: row.id,
    name: row.name,
    floor: row.floor,
    zoneType: row.zone_type,
    description: row.description,
    x: row.x,
    y: row.y,
    z: row.z,
    width: row.width,
    depth: row.depth,
    color: row.color,
    scanGlbUrl: row.scan_glb_url,
  };
}

function mapPage(row: PageRow): WikiPage {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    markdownBody: row.markdown_body,
    category: row.category,
    categoryId: row.category_id ?? null,
    status: row.status,
    entryType: normalizeEntryType(row.entry_type),
    parentSlug: row.parent_slug ?? null,
    relatedSlugs: parseStringArray(row.related_slugs),
    videoUrl: row.video_url ?? null,
    audioUrl: row.audio_url ?? null,
    roomId: row.room_id,
    locationMode: row.location_mode === "outdoor" ? "outdoor" : "indoor",
    lat: row.lat,
    lng: row.lng,
    altitude: row.altitude,
    heading: row.heading,
    pinX: row.pin_x,
    pinY: row.pin_y,
    pinZ: row.pin_z,
    requiredRole: (["viewer", "member", "editor", "host", "admin"].includes(row.required_role)
      ? row.required_role
      : "viewer") as HubRole,
    stewardContact: row.steward_contact,
    rules: parseStringArray(row.rules_json),
    media: parseJsonArray<WikiMedia>(row.media_json),
    highlights: parseJsonArray<WikiHighlight>(row.highlights_json),
    videoHighlights: parseJsonArray<WikiHighlight>(row.video_highlights),
    authorPubkey: row.author_pubkey,
    authorName: row.author_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRevision(row: RevisionRow): WikiRevision {
  let snapshot: unknown = null;
  try {
    snapshot = JSON.parse(row.snapshot_json);
  } catch {
    snapshot = null;
  }
  return {
    id: row.id,
    pageId: row.page_id,
    version: row.version,
    snapshot,
    authorPubkey: row.author_pubkey,
    authorName: row.author_name,
    createdAt: row.created_at,
  };
}

const SEED_ROOMS: Room[] = [
  {
    id: "main-hall",
    name: "Main Hall & Gathering Space",
    floor: 0,
    zoneType: "indoor",
    description: "Open gathering hall for weekly theme sessions, lightning talks, demos, and community meals.",
    x: -4.5,
    y: 0,
    z: -3.5,
    width: 7,
    depth: 6,
    color: "#3b82f6",
    scanGlbUrl: null,
  },
  {
    id: "kitchen-coffee",
    name: "Community Kitchen & Coffee Bar",
    floor: 0,
    zoneType: "indoor",
    description: "Shared kitchen, espresso bar, grinder, fridge, and dishwashing station for community meals and coffee.",
    x: -4.5,
    y: 0,
    z: 3.8,
    width: 7,
    depth: 5,
    color: "#10b981",
    scanGlbUrl: null,
  },
  {
    id: "quiet-coworking",
    name: "Quiet Coworking & Call Booths",
    floor: 1,
    zoneType: "indoor",
    description: "Upstairs focus area with monitor desks, bookable call booths, and a reading nook.",
    x: 4.0,
    y: 3.4,
    z: 3.8,
    width: 6.5,
    depth: 5,
    color: "#8b5cf6",
    scanGlbUrl: null,
  },
  {
    id: "hardware-lab",
    name: "Convivial Tech & Hardware Workshop",
    floor: 0,
    zoneType: "indoor",
    description: "Soldering benches with fume extraction, 3D printers, test equipment, and tools for open hardware prototyping.",
    x: 4.0,
    y: 0,
    z: -3.5,
    width: 6.5,
    depth: 6,
    color: "#f59e0b",
    scanGlbUrl: null,
  },
  {
    id: "outdoor-courtyard",
    name: "Courtyard, Trails & Alpine Valley",
    floor: 0,
    zoneType: "outdoor",
    description: "Garden courtyard and gateway to alpine trails, rivers, forests, and the surrounding valley.",
    x: -0.25,
    y: 0,
    z: 10.2,
    width: 15,
    depth: 5,
    color: "#22c55e",
    scanGlbUrl: null,
  },
];

function seedPages(now: string): WikiPage[] {
  return [
    {
      id: "page-welcome-to-valley-of-the-commons",
      slug: "welcome-to-valley-of-the-commons",
      title: "Welcome to Valley of the Commons",
      summary:
        "Start here: what Valley of the Commons is, when the Second Edition runs at Commons Hub in Austria, and the nine weekly worlds to explore.",
      markdownBody: `Valley of the Commons is a nine-week gathering at Commons Hub in Austria. The Second Edition runs from 4 July to 5 September 2027 in an alpine valley surrounded by rocky mountains, lush forests, and pristine rivers.

## What Valley of the Commons is

### A shared gathering in an alpine valley
Valley of the Commons brings people together at Commons Hub to live, learn, build, and practice commoning for nine weeks. Expect a mix of shared meals, hands-on workshops, deep conversations, outdoor time, and open space to start your own sessions.

### Nine weeks. Nine worlds to explore
Each week of the Second Edition opens a different world:
- **Commoning** — shared stewardship, governance, and everyday practices for living and working together.
- **Distributed Computing & Convivial Technologies** — resilient, community-owned tools and technology that fits human scale.
- **AI: Promise & Peril** — honest exploration of what AI enables, what it risks, and how communities can shape it.
- **Prologue to Protopia** — prototypes, stories, and practices for a better-than-present future.
- **Intersect** — connections across disciplines, communities, and ways of knowing.
- **The Happening** — participation, co-creation, and collective experience.
- **Privacy & Autonomy** — practical digital safety, self-determination, and control over your own data.
- **More-than-Human** — ecology, rivers, forests, mountains, and the living world we share.
- **Mutualism & Solidarity Economies** — cooperation, care, and economies built on mutual support.

## Getting ready

### Planning to join
Start with Visiting & Preparing for the Valley for practical guidance on preparing for an alpine summer and connecting with hosts before you travel. Check the official Valley of the Commons website and messages from @commons-hosts on Belfry for current dates, registration, and arrival details.

### Once you are here
Sign in with Belfry, read Belfry Accounts, Roles & House Culture, and find your way around the five hub spaces: the Main Hall & Gathering Space, the Community Kitchen & Coffee Bar, Quiet Coworking & Call Booths, the Convivial Tech & Hardware Workshop, and the Courtyard, Trails & Alpine Valley.

## Using this wiki

### Find what you need
Every published post is readable with a Belfry sign-in. Search by phrase, browse by category, or open a space to see its guide and sub-posts.

### Add what you learn
Members and hosts can create top-level posts and reply with sub-posts (threads). Use ## headings for main sections and ### for subsections, name a steward, and link related posts so the next person can follow the thread.`,
      category: "guide",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["visiting-and-getting-here", "belfry-accounts-and-roles"],
      videoUrl: null,
      audioUrl: null,
      roomId: "main-hall",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -4.5,
      pinY: 0.4,
      pinZ: -2.2,
      requiredRole: "viewer",
      stewardContact: "@commons-hosts",
      rules: [
        "Sign in with Belfry before using shared space or equipment.",
        "Treat every room like a shared library — leave it cleaner than you found it.",
        "Ping @commons-hosts if something is broken, missing, or unsafe.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-visiting-and-getting-here",
      slug: "visiting-and-getting-here",
      title: "Visiting & Preparing for the Valley",
      summary:
        "Practical preparation for people planning to join the valley: what to expect, what to pack for mountains, rivers, and forests, how arrival orientation works, and how to connect with hosts on Belfry.",
      markdownBody: `Valley of the Commons takes place at Commons Hub in Austria, in an alpine valley surrounded by rocky mountains, lush forests, and pristine rivers. This guide is for people thinking about coming to the Second Edition (4 July - 5 September 2027), and for anyone preparing to arrive.

## Before you travel

### Confirm your plans
The Second Edition runs from 4 July to 5 September 2027 at Commons Hub in Austria. Check the official Valley of the Commons website and messages from @commons-hosts on Belfry for registration, travel advice, and arrival details before you book anything.

### What to expect in an alpine village
Expect mountain weather that can change quickly: warm sunny afternoons, cool evenings, and occasional rain. Village life is quieter and more seasonal than a city. Bring patience, flexibility, and a willingness to share space and meals with others.

### Packing for mountains, rivers, and forests
For a full list, open the sub-post Packing checklist for an alpine summer at Commons Hub. At a minimum, bring:
- Layers and a waterproof outer shell.
- Sturdy shoes for walking and a separate pair of sandals or water shoes for rivers.
- A refillable water bottle, sun protection, and a warm layer for evenings.
- Any personal medication you need, plus a small first-aid kit.

## Arriving and orientation

### Arrival orientation
Arrival orientation introduces the Commons Hub spaces, shared house culture, safety basics, and the weekly rhythm of the nine worlds. Look out for the orientation notice from your hosts and ask at the Main Hall & Gathering Space if you are unsure where to start.

### Connecting with hosts on Belfry
Sign in to this wiki with Belfry. In Belfry, find the valley group and message @commons-hosts with your arrival questions. Hosts and stewards also post updates here and in community channels, so check your notifications before travelling.

## Supporting each other

### Ask early
If you have accessibility needs, dietary requirements, or questions about the programme, contact @commons-hosts in advance so the community can help.

### Share what you learn
After you arrive, add notes, photos, or short voice/video explainers to this wiki. If you find something missing in this guide, start a sub-post on this page so others can benefit.`,
      category: "guide",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["welcome-to-valley-of-the-commons", "alpine-trails-rivers-and-outdoor-life"],
      videoUrl: null,
      audioUrl: null,
      roomId: "outdoor-courtyard",
      locationMode: "outdoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -0.25,
      pinY: 0.2,
      pinZ: 10.2,
      requiredRole: "viewer",
      stewardContact: "@commons-hosts",
      rules: [
        "Check the official valley website and Belfry updates before you travel.",
        "Prepare for changing mountain weather with layers and rain protection.",
        "Message @commons-hosts early if you have accessibility or dietary needs.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-belfry-accounts-and-roles",
      slug: "belfry-accounts-and-roles",
      title: "Belfry Accounts, Roles & House Culture",
      summary:
        "How Sign in with Belfry works, what viewers, members, and hosts can do, and the commoning and guest etiquette that keeps the hub welcoming.",
      markdownBody: `Valley of the Commons uses Belfry as the shared identity and account layer for the wiki and hub spaces. This page explains the account roles, how stewardship works, and how to take part in the wiki.

## Signing in with Belfry

### One account for the hub
Choose "Sign in with Belfry" in the top bar. Your Belfry account identifies you across the wiki, messages, and hub tools without a separate password for each service.

### If you cannot sign in
Make sure you are using the right Belfry domain, or ask @commons-hosts for help. Local demo accounts may be available in development environments, but real participation uses a real Belfry sign-in.

## Roles

### Viewer
Anyone signed in with Belfry can read published posts, browse spaces, and use search. Viewers can comment through hosts and attend public sessions.

### Member
Members can create and edit posts on the wiki, start sub-posts (threads), and use shared rooms and equipment after any required orientation. Check each space guide for its access requirements.

### Host
Hosts are community stewards who welcome newcomers, look after spaces, moderate the wiki, and coordinate weekly gatherings. Steward contacts are listed on each post (for example @commons-hosts, @kitchen-stewards, @workshop-stewards, @av-stewards, and @outdoor-stewards).

## Commoning and house culture

### Stewardship, not service
Everyone helps keep shared spaces usable: wipe counters, return tools, reset chairs, and report problems early. Stewards coordinate, but the hub works because everyone participates.

### Guest etiquette
Guests should stay with the member who invited them, respect shared-space quiet and safety rules, and leave rooms as they found them. Ask @commons-hosts before bringing guests into restricted workshop areas.

### Safety and respect
Use safety equipment where required, respect others' privacy and boundaries, and raise concerns with a host rather than confronting someone alone. For urgent safety issues, find a host right away.

## Contributing to this wiki

### Creating posts and sub-posts
Top-level posts cover a space, guide, rule, or project. Use sub-posts (threads) for questions, updates, and detailed notes under an existing post. Link related posts so readers can move between them.

### Writing style
Write in plain Markdown with ## main sections and ### subsections. Keep summaries short, name the responsible steward, and update rules when the community agrees on a change.`,
      category: "rule",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["welcome-to-valley-of-the-commons", "main-hall-and-gatherings"],
      videoUrl: null,
      audioUrl: null,
      roomId: "main-hall",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -5.8,
      pinY: 0.4,
      pinZ: -3.5,
      requiredRole: "viewer",
      stewardContact: "@commons-hosts",
      rules: [
        "Sign in with Belfry to read and contribute to the wiki.",
        "Members and hosts may create posts and sub-posts; keep edits constructive.",
        "Stay with your guests, respect shared spaces, and ask before entering restricted areas.",
        "Report damage or safety issues to @commons-hosts the same day.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-espresso-machine-coffee-bar",
      slug: "espresso-machine-coffee-bar",
      title: "Community Kitchen & Coffee Bar",
      summary:
        "How to start the shared espresso machine, pull a clean shot, steam milk, backflush, and keep the community kitchen clean and stocked.",
      markdownBody: `The Community Kitchen & Coffee Bar is where people cook together, make coffee, and talk. It is a shared space, so leave it cleaner than you found it and help the next person start their day easily.

## Espresso machine basics

### Startup
Check that the water reservoir is filled with fresh water and that the drip tray is empty. Turn the machine on and let it heat until the pressure and temperature indicators are stable, usually around 10 to 15 minutes. Purge the group head briefly before your first shot.

### Pulling a shot
Weigh about 18 g of ground coffee into the double basket, level the bed, and tamp evenly. Lock the portafilter and start the shot. A useful starting point is roughly 36 g of espresso out in 28 to 32 seconds. Adjust the grind finer if the shot runs fast and tastes sour, or coarser if it chokes and tastes bitter.

### Steaming milk
Fill a cold pitcher about one third full. Purge the steam wand, then stretch the milk with the tip just under the surface and roll to incorporate foam. Stop around 60 to 65 °C so the milk stays sweet. Wipe the wand with a damp cloth and purge again after use.

### Cleaning and backflushing
After every shot, knock out the puck, rinse the basket, and wipe the group head. Rinse the steam wand and clean any milk spills immediately. Run a water backflush at the end of the day, and follow @kitchen-stewards' posted routine for detergent backflushing.

## Shared cooking

### Using the kitchen together
Coordinate around meals and give others space at the stove and sink. Label any food you store with your name and date, and keep shared shelves and the fridge tidy. Ask before using ingredients that belong to someone else.

### Cleaning up
Wash, dry, and put away dishes after eating. Wipe counters and the table, clear the sink, and sort waste according to the labels by the bins. Take dishes and leftovers out of shared areas before leaving.

## Restocking and upkeep

### Beans, milk, and supplies
Keep unopened coffee beans sealed and note the roast date when a new bag is opened. Rotate milk and other shared supplies so older items are used first. If something is running low, message @kitchen-stewards so it can be restocked before the next meal.

### Reporting problems
If the grinder needs recalibrating, the machine leaks, or a refrigerator is not keeping food cold, message @kitchen-stewards and add a note near the equipment. Do not attempt repairs you are not trained for.`,
      category: "equipment",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["belfry-accounts-and-roles", "main-hall-and-gatherings"],
      videoUrl: null,
      audioUrl: null,
      roomId: "kitchen-coffee",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -4.2,
      pinY: 0.9,
      pinZ: 4.1,
      requiredRole: "viewer",
      stewardContact: "@kitchen-stewards",
      rules: [
        "Clean the steam wand, basket, and drip tray after every use.",
        "Aim for about 18 g in and 36 g out in 28–32 seconds for a double shot.",
        "Label stored food with your name and date, and rotate shared supplies.",
        "Wash, dry, and put away dishes immediately after eating.",
        "Report machine faults or low stock to @kitchen-stewards.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-quiet-coworking-call-booths",
      slug: "quiet-coworking-call-booths",
      title: "Quiet Coworking & Call Booths",
      summary:
        "Deep-work hours, monitor desks, call booths, and shared workspace etiquette for the upstairs focus area.",
      markdownBody: `Quiet Coworking & Call Booths is the upstairs focus area for writing, coding, remote work, and online meetings. Treat it like a shared library: quiet conversation is welcome, but calls and meetings belong in a booth.

## Deep-work hours

### Respecting focus time
Mornings and early afternoons are the busiest deep-work blocks. During these hours, keep voices low, use headphones for audio, and take calls to a booth. If a topic needs a longer discussion, move to the courtyard or the Main Hall & Gathering Space.

### Room layout
The room has hot desks along the window wall, several desks with monitors and docking stations, a small reading nook, and two call booths. Whiteboards are for short sketches; wipe them when you finish.

## Monitor desks

### Using a desk
Monitors, keyboards, and docks are shared and available on a first-come basis. If you step away for more than about 30 minutes, pack up your things so someone else can use the space. Keep food and uncovered drinks away from desks and charge laptops using the dock or the marked outlets.

### Leaving a desk
Log out of shared browsers, wipe the desk, and tuck cables away before leaving. Report a broken monitor, dock, or lamp to @commons-hosts so it can be fixed.

## Call booths

### Booking and using booths
Both booths can be reserved on the shared calendar; scan the code on the door or ask a host for the booking link. Keep sessions to the length of your slot and release unused time early if you finish. Close the door fully, use headphones, and keep your voice at a normal level. The booths reduce noise but are not fully soundproof, so avoid speakerphone.

### After a call
Switch off the light and fan if you used them, leave the door open, and take any cups or paper with you.

## Shared workspace etiquette

### Quiet and safety
Use headphones for music and video, silence notifications, and avoid strong-smelling food. Keep walkways and emergency exits clear. If someone is disruptive, ping @commons-hosts instead of confronting them directly.`,
      category: "space",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["belfry-accounts-and-roles", "workshops-hardware-and-tools"],
      videoUrl: null,
      audioUrl: null,
      roomId: "quiet-coworking",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 4.1,
      pinY: 3.6,
      pinZ: 4.2,
      requiredRole: "viewer",
      stewardContact: "@commons-hosts",
      rules: [
        "Take calls and meetings in a call booth or the courtyard, never at a desk.",
        "Use headphones for all audio and keep phone notifications silent.",
        "Leave a hot desk after 30 minutes away so others can use it.",
        "Book call booths on the shared calendar and release unused time.",
        "No food or uncovered drinks at monitor desks.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-workshops-hardware-and-tools",
      slug: "workshops-hardware-and-tools",
      title: "Convivial Tech & Hardware Workshop",
      summary:
        "Soldering stations, fume extraction, 3D printers, open hardware prototyping, and how to return tools in the Convivial Tech & Hardware Workshop.",
      markdownBody: `The Convivial Tech & Hardware Workshop is a shared space for repairing, prototyping, and building open hardware. Members who have completed a safety orientation may use the soldering and fabrication tools; ask @workshop-stewards if you need an introduction.

## Soldering stations

### Safety setup
Put on safety glasses and turn on the fume extractor before heating an iron. Work on the heat-resistant mat, keep drinks off the bench, and clear paper and packaging away from hot tips. Never leave a powered soldering iron unattended.

### Temperature and technique
Set the station to about 350 °C for leaded solder and 370 °C for lead-free solder, and never exceed 400 °C. Tin the tip before use and again before returning the iron to its stand. Use the correct tip for the job: a medium chisel tip for wires and a fine conical tip for circuit boards.

### Supplies
Solder, flux, heat-shrink, braid, and spare tips live in the labelled drawers. Return anything you borrow so the next person can find it.

## Fume extraction

### Using the extractor
Position the hood about 15 cm from the joint and on the side away from your face. Check that the airflow indicator moves before you start. Leave the fan running for a couple of minutes after the last joint.

### Maintenance
Do not remove or cover filters. If the extractor is noisy or the airflow is weak, stop soldering, move to another station, and tag the equipment for @workshop-stewards.

## 3D printers

### Preparing a print
Slice with the shared profile unless a steward has approved another material. Book the printer in the shared calendar before starting, and stay for the first layer whenever possible. Remove purge lines and support material from the build plate when you finish.

### Materials and overnight prints
Use the labelled filament spools and return open spools to the sealed storage box so they stay dry. Overnight prints must be checked in person for the first layer and limited to safe, supported materials; check the posted rules before leaving anything running.

## Open hardware prototyping

### Sharing designs
Document what you build: schematics, firmware notes, part lists, and photos. Open hardware projects are easier to reproduce when the next person can follow your notes, so link to related posts and add a thread when you post an update.

### Borrowing tools
Calipers, hex keys, cutters, multimeters, and hot-air tools have marked places on the tool board. Put every tool back when you finish, and report missing or damaged tools to @workshop-stewards.

## Leaving the workshop

### End-of-session checklist
Switch off the iron and fume extractor, clear the bench, sweep clippings into the bin, and wipe the work surface. Close the tool drawers and make sure the room is ready for the next member.`,
      category: "equipment",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["quiet-coworking-call-booths", "main-hall-and-gatherings"],
      videoUrl: null,
      audioUrl: null,
      roomId: "hardware-lab",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 3.8,
      pinY: 0.9,
      pinZ: -3.2,
      requiredRole: "member",
      stewardContact: "@workshop-stewards",
      rules: [
        "Safety glasses and fume extraction are mandatory at soldering benches.",
        "Never leave a powered soldering iron unattended; keep the tip under 400 °C.",
        "Book the 3D printer before slicing and cancel if you cannot make it.",
        "Return open filament spools to the sealed storage box.",
        "Return every tool to its marked place on the tool board when finished.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-main-hall-and-gatherings",
      slug: "main-hall-and-gatherings",
      title: "Main Hall, Talks & Weekly Gatherings",
      summary:
        "Hosting weekly theme sessions and lightning talks in the Main Hall, setting up the AV and projector, and resetting the room afterwards.",
      markdownBody: `The Main Hall & Gathering Space is the largest shared room at Commons Hub. It hosts weekly theme sessions for the nine worlds, lightning talks, demos, community meals, and open gatherings.

## Weekly theme sessions

### Booking a session
Each week explores one of the nine worlds: Commoning, Distributed Computing & Convivial Technologies, AI: Promise & Peril, Prologue to Protopia, Intersect, The Happening, Privacy & Autonomy, More-than-Human, and Mutualism & Solidarity Economies. Reserve a slot on the shared calendar and tell @av-stewards if you need extra microphones, a projector, or rehearsal time.

### Format
Start with a clear question or invitation, leave time for discussion, and end with a short shared note for the wiki. Weekly sessions work well when they mix a short presentation with a participatory activity.

## Lightning talks and demos

### Running a slot
Lightning talks are short, focused talks with a few minutes each and a quick changeover. Introduce each speaker by name and topic, give a one-minute warning, and remind attendees to take longer conversations to the kitchen afterwards.

### Demo tables
Use the folding tables for demos and keep emergency exits and aisles clear. Put a label beside each demo so people know who to ask.

## AV and projector setup

### Connecting a laptop
The lectern has HDMI and USB-C inputs plus adapters for common laptop ports. Select the matching input on the wall panel labelled Screen. If the picture does not appear, press the source button once to rescan and check that your laptop is mirroring the display.

### Microphones and sound
Handheld and lavalier microphones live in the charging dock by the AV rack. Check battery levels before a session, keep mic gain below feedback level, and return every microphone to its dock when finished.

### Powering down
Switch the projector off with the Screen wall panel so the fan can cool down, then turn off the stage lights. Never cut power at the wall while the projector is running.

## Resetting the room

### Chairs, tables, and cables
After an event, return chairs to the posted layout, fold demo tables back into the storage area, check under seats for lost property, and coil cables on the marked hooks. Clear the whiteboard and wipe the lectern.

### Final check
Confirm the projector and stage lights are off, microphones are docked, windows are closed, and the hall is tidy. If something is broken or missing, message @av-stewards the same day.`,
      category: "space",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["welcome-to-valley-of-the-commons", "espresso-machine-coffee-bar"],
      videoUrl: null,
      audioUrl: null,
      roomId: "main-hall",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -4.5,
      pinY: 0.4,
      pinZ: -5.2,
      requiredRole: "member",
      stewardContact: "@av-stewards",
      rules: [
        "Book the Main Hall ahead and tell @av-stewards about extra AV needs.",
        "Use the Screen wall panel to switch inputs and power the projector down.",
        "Keep mic gain below feedback level and return mics to the charging dock.",
        "Reset chairs and tables after events and coil cables on the marked hooks.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-alpine-trails-rivers-and-outdoor-life",
      slug: "alpine-trails-rivers-and-outdoor-life",
      title: "Alpine Trails, Rivers & Outdoor Courtyard",
      summary:
        "Hiking nearby mountain trails, swimming in rivers, forest walks, courtyard hangouts, and neighbour quiet hours in the alpine valley.",
      markdownBody: `Valley of the Commons sits in an alpine valley surrounded by rocky mountains, lush forests, and pristine rivers. The Outdoor Courtyard connects the hub to that landscape and is a favourite place for meals, conversations, and quiet evenings.

## The courtyard

### Using the outdoor space
The courtyard is shared with other people in the building and with our neighbours. Keep paths and gateways clear, return chairs and tables where you found them, and take dishes and rubbish inside to the kitchen.

### Weather
Alpine weather can change quickly. If a storm approaches, move cushions, paper, and electronics inside. Fold parasols in high wind and avoid sheltering under trees during lightning.

## Hiking and mountain trails

### Choosing a route
Check local trail maps and current conditions before setting out. Tell someone where you are going and when you expect to return. Choose a route that matches your fitness and experience, and turn back early if weather or conditions change.

### Mountain safety
Carry water, snacks, a rain layer, sun protection, and a charged phone. Wear sturdy shoes with good grip. Stay on marked trails, respect wildlife and grazing animals, and never hike alone in unfamiliar terrain.

## Rivers and forest walks

### River swims
Only swim where locals and stewards confirm it is safe. Mountain rivers are cold and can rise quickly after rain. Use water shoes on slippery rocks, watch for currents, and never swim alone or after heavy rain.

### Forest walks
Forests around the valley are working ecosystems and neighbours' land. Stay on trails, take everything back with you, keep dogs under control where permitted, and avoid disturbing wildlife.

## Courtyard hangouts

### Shared meals and evenings
The courtyard is a great place for shared meals and conversations. Keep music low or unamplified, and move inside after dark when the neighbours' quiet hours begin.

### Neighbour quiet hours
Quiet hours apply in the courtyard and around the building in the evening and overnight. No amplified music after quiet hours start, keep voices low, close gates gently, and switch off outdoor lights when you head in.

## Respect and safety

### Leave no trace
Pack out rubbish, keep recycling separate, and report anything broken or unsafe to @outdoor-stewards. In an emergency, alert a host and contact local emergency services.`,
      category: "activity-outside",
      status: "published",
      entryType: "post",
      parentSlug: null,
      relatedSlugs: ["visiting-and-getting-here", "espresso-machine-coffee-bar"],
      videoUrl: null,
      audioUrl: null,
      roomId: "outdoor-courtyard",
      locationMode: "outdoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -0.25,
      pinY: 0,
      pinZ: 10.2,
      requiredRole: "viewer",
      stewardContact: "@outdoor-stewards",
      rules: [
        "Check trail conditions before hiking and tell someone your route.",
        "Only swim where locals and stewards confirm the river is safe.",
        "Respect neighbour quiet hours — no amplified music, keep voices low.",
        "Take dishes and rubbish inside and return furniture where you found it.",
        "Stay on marked trails and pack out everything you bring.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-dialing-in-light-roast-espresso-beans",
      slug: "dialing-in-light-roast-espresso-beans",
      title: "Dialing in light-roast espresso beans",
      summary:
        "Grind settings, dose, yield, and timing notes for dialling in the light-roast espresso beans on the coffee bar grinder.",
      markdownBody: `Light-roast beans are denser and often need a finer grind and a slightly longer extraction than darker roasts. This sub-post collects settings that people on the coffee bar have found useful for the current light-roast beans — reply with your own notes.

## Starting recipe

### Dose and yield
Start with 18 g in and aim for about 36 to 38 g out. Light roasts can take a little more water, so do not worry if the shot runs a few seconds longer than a classic double.

### Grind setting
Begin one or two steps finer than the current marked setting and adjust in small increments. Change only one variable at a time so you can tell what made the difference.

## Reading the shot

### Fast and sour
If the shot runs under about 25 seconds and tastes sharp or grassy, grind finer. Light roasts can channel easily — stir the grounds with a WDT tool before tamping to level the bed.

### Slow and bitter
If the shot chokes past about 38 seconds and tastes dry, back off the grind slightly. Beans that are very fresh also degas and pull erratically; letting them rest a few days helps.

## Sharing your results

### Update the log
Write any successful recipe on the whiteboard beside the grinder or reply here with the dose, yield, time, and taste notes. When the bag is nearly empty, ping @kitchen-stewards so a replacement is ordered before the weekend.`,
      category: "equipment",
      status: "published",
      entryType: "thread",
      parentSlug: "espresso-machine-coffee-bar",
      relatedSlugs: ["espresso-machine-coffee-bar"],
      videoUrl: null,
      audioUrl: null,
      roomId: "kitchen-coffee",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -4.2,
      pinY: 0.9,
      pinZ: 4.1,
      requiredRole: "viewer",
      stewardContact: "@kitchen-stewards",
      rules: [
        "Change the grind in small steps and log the recipe beside the grinder.",
        "Leave the coffee bar clean and ready for the next person.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-what-to-pack-for-alpine-summer",
      slug: "what-to-pack-for-alpine-summer",
      title: "Packing checklist for an alpine summer at Commons Hub",
      summary:
        "A practical packing checklist for an alpine summer at Commons Hub, covering mountain weather, rivers, trails, shared workspaces, and everyday comfort.",
      markdownBody: `The valley has rocky mountains, lush forests, and pristine rivers, and the summer weather can shift quickly from warm sunshine to cool rain. Use this checklist to pack comfortably for the Second Edition (4 July - 5 September 2027) without overpacking.

## Mountains and weather

### Layers and rain gear
- Breathable base layers and warm mid-layers.
- A waterproof jacket with a hood and a small packable umbrella.
- Warm socks and a beanie or light hat for cool evenings.
- Sun hat, sunglasses, and high-factor sunscreen.

### Footwear
- Broken-in walking or hiking shoes with good grip.
- Sandals or water shoes for rivers and the courtyard.
- Comfy indoor shoes or slippers for shared spaces.

## Rivers and trails

### Day walks and swims
- A refillable water bottle and a small daypack.
- Quick-dry towel and swimwear.
- A dry bag or waterproof pouch for your phone and valuables.
- Basic first-aid items, including blister plasters.

## Work and shared spaces

### Tools and tech
- Laptop and charger, plus headphones for quiet coworking and call booths.
- Adapters for shared monitors and projectors if you plan to present.
- Notebook or reusable note-taking setup.
- Any specialist tools or components for workshops, packed safely.

### For the kitchen and community
- An apron or clothes you do not mind getting messy.
- A favourite recipe or snack to share.
- Reusable cup or bottle with your name on it.

## Comfort and community

### Everyday essentials
- Personal medications and toiletries.
- Earplugs or an eye mask if you are sensitive to noise or light.
- A small laundry bag and a few clothes pegs.
- A book or instrument for quiet evenings.

### Nice to have
- A reusable shopping bag.
- A small power strip for shared desk areas.
- Photos, stickers, or small things from home to share your culture.

## Before you close the bag

### Check the forecast and limits
Check the weather forecast for the valley close to departure, and check the official Valley of the Commons website or messages from @commons-hosts for any updates on what to bring or what is provided on site.`,
      category: "guide",
      status: "published",
      entryType: "thread",
      parentSlug: "visiting-and-getting-here",
      relatedSlugs: ["visiting-and-getting-here"],
      videoUrl: null,
      audioUrl: null,
      roomId: "outdoor-courtyard",
      locationMode: "outdoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -0.25,
      pinY: 0.2,
      pinZ: 10.2,
      requiredRole: "viewer",
      stewardContact: "@commons-hosts",
      rules: [
        "Check the forecast before departure and pack layers for changing mountain weather.",
        "Bring sturdy shoes for trails and separate footwear for rivers.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Valley of the Commons Stewards",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function insertPageRow(db: Db, page: WikiPage): void {
  db.prepare(
    `INSERT INTO wiki_pages (
      id, slug, title, summary, markdown_body, category, status, entry_type,
      parent_slug, related_slugs, video_url, audio_url, room_id,
      location_mode, lat, lng, altitude, heading, pin_x, pin_y, pin_z,
      required_role, steward_contact, rules_json, media_json, highlights_json,
      video_highlights, author_pubkey, author_name, created_at, updated_at
    ) VALUES (
      @id, @slug, @title, @summary, @markdownBody, @category, @status, @entryType,
      @parentSlug, @relatedSlugs, @videoUrl, @audioUrl, @roomId,
      @locationMode, @lat, @lng, @altitude, @heading, @pinX, @pinY, @pinZ,
      @requiredRole, @stewardContact, @rulesJson, @mediaJson, @highlightsJson,
      @videoHighlights, @authorPubkey, @authorName, @createdAt, @updatedAt
    )`,
  ).run({
    id: page.id,
    slug: page.slug,
    title: page.title,
    summary: page.summary,
    markdownBody: page.markdownBody,
    category: page.category,
    status: page.status,
    entryType: page.entryType,
    parentSlug: page.parentSlug,
    relatedSlugs: JSON.stringify(page.relatedSlugs),
    videoUrl: page.videoUrl,
    audioUrl: page.audioUrl,
    roomId: page.roomId,
    locationMode: page.locationMode,
    lat: page.lat,
    lng: page.lng,
    altitude: page.altitude,
    heading: page.heading,
    pinX: page.pinX,
    pinY: page.pinY,
    pinZ: page.pinZ,
    requiredRole: page.requiredRole,
    stewardContact: page.stewardContact,
    rulesJson: JSON.stringify(page.rules),
    mediaJson: JSON.stringify(page.media),
    highlightsJson: JSON.stringify(page.highlights),
    videoHighlights: JSON.stringify(page.videoHighlights),
    authorPubkey: page.authorPubkey,
    authorName: page.authorName,
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
  });
}

function insertRevisionRow(
  db: Db,
  page: WikiPage,
  version: number,
  authorPubkey: string,
  authorName: string,
  createdAt: string,
): void {
  db.prepare(
    `INSERT INTO wiki_revisions (page_id, version, snapshot_json, author_pubkey, author_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(page.id, version, JSON.stringify(page), authorPubkey, authorName, createdAt);
}

function createSchema(db: Db): void {
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      floor INTEGER NOT NULL DEFAULT 0,
      zone_type TEXT NOT NULL DEFAULT 'indoor',
      description TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      z REAL NOT NULL DEFAULT 0,
      width REAL NOT NULL DEFAULT 4,
      depth REAL NOT NULL DEFAULT 4,
      color TEXT NOT NULL DEFAULT '#3b82f6',
      scan_glb_url TEXT
    );

    CREATE TABLE IF NOT EXISTS wiki_pages (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      markdown_body TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'published',
      entry_type TEXT NOT NULL DEFAULT 'post',
      parent_slug TEXT,
      related_slugs TEXT NOT NULL DEFAULT '[]',
      video_url TEXT,
      audio_url TEXT,
      room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
      location_mode TEXT NOT NULL DEFAULT 'indoor',
      lat REAL,
      lng REAL,
      altitude REAL,
      heading REAL,
      pin_x REAL NOT NULL DEFAULT 0,
      pin_y REAL NOT NULL DEFAULT 0,
      pin_z REAL NOT NULL DEFAULT 0,
      required_role TEXT NOT NULL DEFAULT 'viewer',
      steward_contact TEXT NOT NULL DEFAULT '',
      rules_json TEXT NOT NULL DEFAULT '[]',
      media_json TEXT NOT NULL DEFAULT '[]',
      highlights_json TEXT NOT NULL DEFAULT '[]',
      video_highlights TEXT NOT NULL DEFAULT '[]',
      author_pubkey TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      author_pubkey TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_wiki_pages_category ON wiki_pages(category);
    CREATE INDEX IF NOT EXISTS idx_wiki_pages_room ON wiki_pages(room_id);
    CREATE INDEX IF NOT EXISTS idx_wiki_revisions_page ON wiki_revisions(page_id);
  `);

  migrateSchema(db);
}

const PAGE_COLUMN_MIGRATIONS: Array<{ column: string; ddl: string }> = [
  {
    column: "entry_type",
    ddl: "ALTER TABLE wiki_pages ADD COLUMN entry_type TEXT NOT NULL DEFAULT 'wiki'",
  },
  { column: "parent_slug", ddl: "ALTER TABLE wiki_pages ADD COLUMN parent_slug TEXT" },
  {
    column: "related_slugs",
    ddl: "ALTER TABLE wiki_pages ADD COLUMN related_slugs TEXT NOT NULL DEFAULT '[]'",
  },
  { column: "video_url", ddl: "ALTER TABLE wiki_pages ADD COLUMN video_url TEXT" },
  { column: "audio_url", ddl: "ALTER TABLE wiki_pages ADD COLUMN audio_url TEXT" },
  {
    column: "video_highlights",
    ddl: "ALTER TABLE wiki_pages ADD COLUMN video_highlights TEXT NOT NULL DEFAULT '[]'",
  },
];

/** Idempotently adds any wiki_pages columns missing from an older database. */
function migrateSchema(db: Db): void {
  const rows = db.prepare("PRAGMA table_info(wiki_pages)").all() as Array<{ name: string }>;
  const existing = new Set(rows.map((row) => row.name));
  for (const migration of PAGE_COLUMN_MIGRATIONS) {
    if (!existing.has(migration.column)) {
      db.exec(migration.ddl);
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wiki_pages_entry_type ON wiki_pages(entry_type);
    CREATE INDEX IF NOT EXISTS idx_wiki_pages_parent_slug ON wiki_pages(parent_slug);
  `);
}

function seedDatabase(db: Db): void {
  // Idempotently seed the Valley of the Commons rooms (insert missing by id).
  const insertRoom = db.prepare(
    `INSERT OR IGNORE INTO rooms (id, name, floor, zone_type, description, x, y, z, width, depth, color, scan_glb_url)
     VALUES (@id, @name, @floor, @zoneType, @description, @x, @y, @z, @width, @depth, @color, @scanGlbUrl)`,
  );
  const seedRooms = db.transaction((rooms: Room[]) => {
    for (const room of rooms) insertRoom.run(room);
  });
  seedRooms(SEED_ROOMS);

  // Idempotently seed the Valley of the Commons posts and sub-posts even on
  // existing databases (matched by slug, so existing edits are preserved).
  const now = new Date().toISOString();
  const seededPages = seedPages(now);
  const seedPosts = db.transaction((items: WikiPage[]) => {
    for (const page of items) {
      const existing = db
        .prepare("SELECT id FROM wiki_pages WHERE slug = ?")
        .get(page.slug) as { id: string } | undefined;
      if (existing) continue;
      insertPageRow(db, page);
      insertRevisionRow(db, page, 1, page.authorPubkey, page.authorName, page.createdAt);
    }
  });
  seedPosts(seededPages);
}

function initDb(): Db {
  const db = new Database(getDbPath());
  createSchema(db);
  seedDatabase(db);
  return db;
}

export function getDb(): Db {
  const globals = globalThis as unknown as DbGlobals;
  if (!globals.__openbelfryWikiDb) {
    globals.__openbelfryWikiDb = initDb();
  }
  return globals.__openbelfryWikiDb;
}

/** Closes and clears the cached connection (used by tests). */
export function closeDb(): void {
  const globals = globalThis as unknown as DbGlobals;
  if (globals.__openbelfryWikiDb) {
    globals.__openbelfryWikiDb.close();
    globals.__openbelfryWikiDb = undefined;
  }
}

// ---------------------------------------------------------------------------
// Rooms CRUD
// ---------------------------------------------------------------------------

export function listRooms(): Room[] {
  const rows = getDb()
    .prepare("SELECT * FROM rooms ORDER BY floor ASC, name ASC")
    .all() as RoomRow[];
  return rows.map(mapRoom);
}

export function getRoom(id: string): Room | null {
  const row = getDb().prepare("SELECT * FROM rooms WHERE id = ?").get(id) as RoomRow | undefined;
  return row ? mapRoom(row) : null;
}

export function createRoom(input: RoomInput): Room {
  const room: Room = {
    id: input.id?.trim() || `room-${randomUUID().slice(0, 8)}`,
    name: input.name,
    floor: input.floor ?? 0,
    zoneType: input.zoneType ?? "indoor",
    description: input.description ?? "",
    x: input.x ?? 0,
    y: input.y ?? 0,
    z: input.z ?? 0,
    width: input.width ?? 4,
    depth: input.depth ?? 4,
    color: input.color ?? "#3b82f6",
    scanGlbUrl: input.scanGlbUrl ?? null,
  };

  getDb()
    .prepare(
      `INSERT INTO rooms (id, name, floor, zone_type, description, x, y, z, width, depth, color, scan_glb_url)
       VALUES (@id, @name, @floor, @zoneType, @description, @x, @y, @z, @width, @depth, @color, @scanGlbUrl)`,
    )
    .run(room);

  syncTableRowById(getDb(), "rooms", room.id);
  return room;
}

export function updateRoom(id: string, patch: Partial<RoomInput>): Room | null {
  const existing = getRoom(id);
  if (!existing) return null;

  const next: Room = {
    ...existing,
    name: patch.name ?? existing.name,
    floor: patch.floor ?? existing.floor,
    zoneType: patch.zoneType ?? existing.zoneType,
    description: patch.description ?? existing.description,
    x: patch.x ?? existing.x,
    y: patch.y ?? existing.y,
    z: patch.z ?? existing.z,
    width: patch.width ?? existing.width,
    depth: patch.depth ?? existing.depth,
    color: patch.color ?? existing.color,
    scanGlbUrl: patch.scanGlbUrl !== undefined ? patch.scanGlbUrl : existing.scanGlbUrl,
  };

  getDb()
    .prepare(
      `UPDATE rooms SET
        name = @name, floor = @floor, zone_type = @zoneType, description = @description,
        x = @x, y = @y, z = @z, width = @width, depth = @depth, color = @color,
        scan_glb_url = @scanGlbUrl
       WHERE id = @id`,
    )
    .run(next);

  syncTableRowById(getDb(), "rooms", next.id);
  return next;
}

export interface DeleteRoomResult {
  deleted: boolean;
  unlinkedPosts: number;
  unlinkedCategories: number;
}

/**
 * Deletes a room inside a transaction, unlinking any wiki pages and curated
 * categories that referenced it rather than cascading their deletion.
 */
export function deleteRoom(id: string): DeleteRoomResult {
  const db = getDb();
  const affectedPageIds: string[] = [];
  const affectedCategoryIds: string[] = [];
  const remove = db.transaction((): DeleteRoomResult => {
    const existing = db.prepare("SELECT id FROM rooms WHERE id = ?").get(id) as
      | { id: string }
      | undefined;
    if (!existing) {
      return { deleted: false, unlinkedPosts: 0, unlinkedCategories: 0 };
    }

    const pageRows = db
      .prepare("SELECT id FROM wiki_pages WHERE room_id = ?")
      .all(id) as Array<{ id: string }>;
    affectedPageIds.push(...pageRows.map((row) => row.id));
    const posts = db.prepare("UPDATE wiki_pages SET room_id = NULL WHERE room_id = ?").run(id);
    let unlinkedCategories = 0;
    const hasCategories = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'categories'")
      .get() as { 1: number } | undefined;
    if (hasCategories) {
      const categoryRows = db
        .prepare("SELECT id FROM categories WHERE space_id = ?")
        .all(id) as Array<{ id: string }>;
      affectedCategoryIds.push(...categoryRows.map((row) => row.id));
      const categories = db
        .prepare("UPDATE categories SET space_id = NULL WHERE space_id = ?")
        .run(id);
      unlinkedCategories = categories.changes;
    }
    db.prepare("DELETE FROM rooms WHERE id = ?").run(id);

    return {
      deleted: true,
      unlinkedPosts: posts.changes,
      unlinkedCategories,
    };
  });
  const result = remove();
  if (result.deleted && isPostgresEnabled()) {
    deleteTableRowFromPg("rooms", id);
    for (const pageId of affectedPageIds) {
      syncTableRowById(db, "wiki_pages", pageId);
    }
    for (const categoryId of affectedCategoryIds) {
      syncTableRowById(db, "categories", categoryId);
    }
  }
  return result;
}

/** Idempotently adds the curator-owned `category_id` column when first needed. */
function ensureWikiPageCategoryIdColumn(db: Db): void {
  const columns = db.prepare("PRAGMA table_info(wiki_pages)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "category_id")) {
    db.exec("ALTER TABLE wiki_pages ADD COLUMN category_id TEXT");
  }
}

/** Persists the curated category link on a page (no-op until a category is sent). */
export function setWikiPageCategoryId(pageId: string, categoryId: string | null): void {
  const db = getDb();
  ensureWikiPageCategoryIdColumn(db);
  db.prepare("UPDATE wiki_pages SET category_id = ? WHERE id = ?").run(categoryId, pageId);
  syncTableRowById(db, "wiki_pages", pageId);
}

// ---------------------------------------------------------------------------
// Wiki pages CRUD
// ---------------------------------------------------------------------------

export function listWikiPages(filters: WikiPageFilters = {}): WikiPage[] {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.category) {
    where.push("category = ?");
    params.push(filters.category);
  }
  if (filters.categoryId) {
    ensureWikiPageCategoryIdColumn(getDb());
    where.push("category_id = ?");
    params.push(filters.categoryId);
  }
  if (filters.roomId) {
    where.push("room_id = ?");
    params.push(filters.roomId);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  if (filters.entryType) {
    where.push("entry_type = ?");
    params.push(filters.entryType);
  }
  if (filters.topLevel === true) {
    where.push("entry_type != 'thread'");
  } else if (filters.topLevel === false) {
    where.push("entry_type = 'thread'");
  }
  if (filters.parentSlug !== undefined) {
    if (filters.parentSlug === null) {
      where.push("parent_slug IS NULL");
    } else {
      where.push("parent_slug = ?");
      params.push(filters.parentSlug);
    }
  }

  const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const rows = getDb()
    .prepare(
      `SELECT * FROM wiki_pages ${clause} ORDER BY created_at DESC, updated_at DESC, title ASC`,
    )
    .all(...params) as PageRow[];
  return rows.map(mapPage);
}

/** Returns the number of threads attached to each parent slug. */
export function countThreadsByParentSlug(): Record<string, number> {
  const rows = getDb()
    .prepare(
      `SELECT parent_slug AS parent_slug, COUNT(*) AS count
       FROM wiki_pages
       WHERE entry_type = 'thread' AND parent_slug IS NOT NULL
       GROUP BY parent_slug`,
    )
    .all() as Array<{ parent_slug: string; count: number }>;
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.parent_slug] = row.count;
  }
  return counts;
}

/** Lists sub-post threads attached to a parent slug in chronological order. */
export function listThreadsByParentSlug(parentSlug: string): WikiPage[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM wiki_pages
       WHERE parent_slug = ? AND entry_type = 'thread'
       ORDER BY created_at ASC, id ASC`,
    )
    .all(parentSlug) as PageRow[];
  return rows.map(mapPage);
}

export function getWikiPageBySlug(slug: string): WikiPage | null {
  const row = getDb().prepare("SELECT * FROM wiki_pages WHERE slug = ?").get(slug) as
    | PageRow
    | undefined;
  return row ? mapPage(row) : null;
}

export function getWikiPageById(id: string): WikiPage | null {
  const row = getDb().prepare("SELECT * FROM wiki_pages WHERE id = ?").get(id) as
    | PageRow
    | undefined;
  return row ? mapPage(row) : null;
}

export function createWikiPage(input: WikiPageInput): WikiPage {
  const now = new Date().toISOString();
  const page: WikiPage = {
    id: input.id?.trim() || `page-${randomUUID()}`,
    slug: input.slug.trim(),
    title: input.title.trim(),
    summary: input.summary ?? "",
    markdownBody: input.markdownBody ?? "",
    category: input.category.trim(),
    categoryId: input.categoryId?.trim() || null,
    status: input.status ?? "published",
    entryType: normalizeEntryType(input.entryType),
    parentSlug: input.parentSlug?.trim() || null,
    relatedSlugs: input.relatedSlugs ?? [],
    videoUrl: input.videoUrl?.trim() || null,
    audioUrl: input.audioUrl?.trim() || null,
    roomId: input.roomId ?? null,
    locationMode: input.locationMode === "outdoor" ? "outdoor" : "indoor",
    lat: input.lat ?? null,
    lng: input.lng ?? null,
    altitude: input.altitude ?? null,
    heading: input.heading ?? null,
    pinX: input.pinX ?? 0,
    pinY: input.pinY ?? 0,
    pinZ: input.pinZ ?? 0,
    requiredRole: input.requiredRole ?? "viewer",
    stewardContact: input.stewardContact ?? "",
    rules: input.rules ?? [],
    media: input.media ?? [],
    highlights: input.highlights ?? [],
    videoHighlights: input.videoHighlights ?? [],
    authorPubkey: input.authorPubkey ?? "",
    authorName: input.authorName ?? "",
    createdAt: now,
    updatedAt: now,
  };

  const db = getDb();
  const insert = db.transaction(() => {
    insertPageRow(db, page);
    insertRevisionRow(db, page, 1, page.authorPubkey, page.authorName, now);
  });
  insert();
  if (input.categoryId !== undefined) {
    setWikiPageCategoryId(page.id, input.categoryId?.trim() || null);
  }
  syncTableRowById(db, "wiki_pages", page.id);
  const latestRevision = db
    .prepare("SELECT * FROM wiki_revisions WHERE page_id = ? ORDER BY id DESC LIMIT 1")
    .get(page.id) as Record<string, unknown> | undefined;
  syncTableRowToPg("wiki_revisions", latestRevision);
  return page;
}

export function updateWikiPage(slug: string, patch: WikiPagePatch): WikiPage | null {
  const existing = getWikiPageBySlug(slug);
  if (!existing) return null;

  const now = new Date().toISOString();
  const next: WikiPage = {
    ...existing,
    slug: patch.slug !== undefined ? patch.slug.trim() : existing.slug,
    title: patch.title !== undefined ? patch.title.trim() : existing.title,
    summary: patch.summary ?? existing.summary,
    markdownBody: patch.markdownBody ?? existing.markdownBody,
    category: patch.category !== undefined ? patch.category.trim() : existing.category,
    status: patch.status ?? existing.status,
    entryType: patch.entryType ?? existing.entryType,
    parentSlug: patch.parentSlug !== undefined ? patch.parentSlug : existing.parentSlug,
    relatedSlugs: patch.relatedSlugs ?? existing.relatedSlugs,
    videoUrl: patch.videoUrl !== undefined ? patch.videoUrl : existing.videoUrl,
    audioUrl: patch.audioUrl !== undefined ? patch.audioUrl : existing.audioUrl,
    roomId: patch.roomId !== undefined ? patch.roomId : existing.roomId,
    locationMode: patch.locationMode ?? existing.locationMode,
    lat: patch.lat !== undefined ? patch.lat : existing.lat,
    lng: patch.lng !== undefined ? patch.lng : existing.lng,
    altitude: patch.altitude !== undefined ? patch.altitude : existing.altitude,
    heading: patch.heading !== undefined ? patch.heading : existing.heading,
    pinX: patch.pinX ?? existing.pinX,
    pinY: patch.pinY ?? existing.pinY,
    pinZ: patch.pinZ ?? existing.pinZ,
    requiredRole: patch.requiredRole ?? existing.requiredRole,
    stewardContact: patch.stewardContact ?? existing.stewardContact,
    rules: patch.rules ?? existing.rules,
    media: patch.media ?? existing.media,
    highlights: patch.highlights ?? existing.highlights,
    videoHighlights: patch.videoHighlights ?? existing.videoHighlights,
    authorPubkey: patch.authorPubkey ?? existing.authorPubkey,
    authorName: patch.authorName ?? existing.authorName,
    createdAt: existing.createdAt,
    updatedAt: now,
  };

  const db = getDb();
  const latest = db
    .prepare("SELECT COALESCE(MAX(version), 0) AS version FROM wiki_revisions WHERE page_id = ?")
    .get(existing.id) as { version: number };
  const nextVersion = latest.version + 1;
  const authorPubkey = patch.authorPubkey ?? existing.authorPubkey;
  const authorName = patch.authorName ?? existing.authorName;

  const update = db.transaction(() => {
    db.prepare(
      `UPDATE wiki_pages SET
        slug = @slug, title = @title, summary = @summary, markdown_body = @markdownBody,
        category = @category, status = @status, entry_type = @entryType,
        parent_slug = @parentSlug, related_slugs = @relatedSlugs,
        video_url = @videoUrl, audio_url = @audioUrl, room_id = @roomId,
        location_mode = @locationMode,
        lat = @lat, lng = @lng, altitude = @altitude, heading = @heading,
        pin_x = @pinX, pin_y = @pinY, pin_z = @pinZ, required_role = @requiredRole,
        steward_contact = @stewardContact, rules_json = @rulesJson, media_json = @mediaJson,
        highlights_json = @highlightsJson, video_highlights = @videoHighlights,
        author_pubkey = @authorPubkey, author_name = @authorName,
        updated_at = @updatedAt
       WHERE id = @id`,
    ).run({
      id: next.id,
      slug: next.slug,
      title: next.title,
      summary: next.summary,
      markdownBody: next.markdownBody,
      category: next.category,
      status: next.status,
      entryType: next.entryType,
      parentSlug: next.parentSlug,
      relatedSlugs: JSON.stringify(next.relatedSlugs),
      videoUrl: next.videoUrl,
      audioUrl: next.audioUrl,
      roomId: next.roomId,
      locationMode: next.locationMode,
      lat: next.lat,
      lng: next.lng,
      altitude: next.altitude,
      heading: next.heading,
      pinX: next.pinX,
      pinY: next.pinY,
      pinZ: next.pinZ,
      requiredRole: next.requiredRole,
      stewardContact: next.stewardContact,
      rulesJson: JSON.stringify(next.rules),
      mediaJson: JSON.stringify(next.media),
      highlightsJson: JSON.stringify(next.highlights),
      videoHighlights: JSON.stringify(next.videoHighlights),
      authorPubkey: next.authorPubkey,
      authorName: next.authorName,
      updatedAt: next.updatedAt,
    });
    insertRevisionRow(db, next, nextVersion, authorPubkey, authorName, now);
  });
  update();
  if (patch.categoryId !== undefined) {
    setWikiPageCategoryId(next.id, patch.categoryId?.trim() || null);
  }
  syncTableRowById(db, "wiki_pages", next.id);
  const latestRevision = db
    .prepare("SELECT * FROM wiki_revisions WHERE page_id = ? ORDER BY id DESC LIMIT 1")
    .get(next.id) as Record<string, unknown> | undefined;
  syncTableRowToPg("wiki_revisions", latestRevision);

  return next;
}

// ---------------------------------------------------------------------------
// Wiki revisions CRUD
// ---------------------------------------------------------------------------

export function listWikiRevisions(pageId: string): WikiRevision[] {
  const rows = getDb()
    .prepare("SELECT * FROM wiki_revisions WHERE page_id = ? ORDER BY version DESC")
    .all(pageId) as RevisionRow[];
  return rows.map(mapRevision);
}

export function getWikiRevision(id: number): WikiRevision | null {
  const row = getDb().prepare("SELECT * FROM wiki_revisions WHERE id = ?").get(id) as
    | RevisionRow
    | undefined;
  return row ? mapRevision(row) : null;
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export function getDbStats(): { rooms: number; pages: number; revisions: number; path: string } {
  const db = getDb();
  const rooms = (db.prepare("SELECT COUNT(*) AS count FROM rooms").get() as { count: number }).count;
  const pages = (db.prepare("SELECT COUNT(*) AS count FROM wiki_pages").get() as { count: number })
    .count;
  const revisions = (
    db.prepare("SELECT COUNT(*) AS count FROM wiki_revisions").get() as { count: number }
  ).count;
  return { rooms, pages, revisions, path: getDbPath() };
}
