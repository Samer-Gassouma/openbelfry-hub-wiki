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
    id: "commons-hub",
    name: "Commons Hub",
    floor: 0,
    zoneType: "indoor",
    description:
      "Commons Hub venue in the valley, with versatile event spaces, a fablab, atelier, and outdoor gym.",
    x: 0,
    y: 0,
    z: 0,
    width: 10,
    depth: 8,
    color: "#3b82f6",
    scanGlbUrl: null,
  },
  {
    id: "fablab",
    name: "Fablab",
    floor: 0,
    zoneType: "indoor",
    description: "Fablab at Commons Hub, one of the venue's facilities alongside its event spaces, atelier, and outdoor gym.",
    x: -5.5,
    y: 0,
    z: -4.5,
    width: 5,
    depth: 4,
    color: "#f59e0b",
    scanGlbUrl: null,
  },
  {
    id: "atelier",
    name: "Atelier",
    floor: 0,
    zoneType: "indoor",
    description: "Atelier at Commons Hub, one of the venue's facilities alongside its event spaces, fablab, and outdoor gym.",
    x: 5.5,
    y: 0,
    z: -4.5,
    width: 5,
    depth: 4,
    color: "#8b5cf6",
    scanGlbUrl: null,
  },
  {
    id: "outdoor-gym",
    name: "Outdoor Gym",
    floor: 0,
    zoneType: "outdoor",
    description: "Outdoor gym at Commons Hub, one of the venue's facilities alongside its event spaces, fablab, and atelier.",
    x: 0,
    y: 0,
    z: 6,
    width: 8,
    depth: 4,
    color: "#22c55e",
    scanGlbUrl: null,
  },
  {
    id: "hoellental",
    name: "Höllental",
    floor: 0,
    zoneType: "outdoor",
    description:
      "Höllental, an alpine valley just an hour south of Vienna, surrounded by high peaks, steep cliffs, cold rushing streams, and dense forests; Vienna's international airport is under two hours away by rail.",
    x: 0,
    y: 0,
    z: 13,
    width: 12,
    depth: 6,
    color: "#10b981",
    scanGlbUrl: null,
  },
];

function seedPages(now: string): WikiPage[] {
  return [
    {
      id: "page-valley-of-the-commons-2027",
      slug: "valley-of-the-commons-2027",
      title: "Valley of the Commons — Second Edition (2027)",
      summary:
        "Second Edition of Valley of the Commons at Commons Hub, Austria | 4 July – 5 September 2027. Nine weeks. Nine worlds to explore.",
      markdownBody: `# Valley of the Commons — Second Edition (2027)

**Commons Hub, Austria | 4 July – 5 September 2027**

> "The ultimate, hidden truth of the world is that it is something that we make, and could just as easily make differently."
>
> — David Graeber

## So let's make it differently, together.

The second edition of the Valley of the Commons turns our alpine village into an intentional container for collective dreaming and building protopian societies. It is an exercise in placemaking that roots big ideas in the realities of our quietly emptying valley, surrounded by rocky mountains, lush forests, and pristine rivers.

Thinkers, builders, artists and neighbours come together to shape the world we are reaching towards. This is an invitation to explore novel ideas, tools and institutional forms that inspire us to drive systemic shifts towards mutual flourishing.

## Nine weeks. Nine worlds to explore.

### 1. Commoning

Beyond the market-state duality, we explore a third way: people sharing what they depend on, and looking after it together. This sets the scene for the summer, and for the valley at large.

### 2. Distributed Computing & Convivial Technologies

What if our tools served us, instead of the other way round? We explore technology that is calm, shared and in the hands of the people who use it.

### 3. AI: Promise & Peril

Leaving big tech's AI gold rush aside, we ask the ethical questions underneath: what would it take for AI to serve humanity, and who gets to decide?

### 4. Prologue to Protopia

Before facing the constraints of reality, let us dream big: hyperstition the solarpunk transition 2050 (tell it until it comes true), weave a playable world beyond the valley's physical confines, and speculate on the metaphysical potential behind both.

### 5. Intersect

Colliding protopian aspirations with a dystopian outlook, we set out to plan for the apocalypse, while planting the seeds of rebirth. Reality notwithstanding, this world is ours to make, starting now.

### 6. The Happening

Living life as if we were already free: we dance, we cook, we play, we build, all of it co-created. Hatching from our determination to remake this world, we begin by celebrating it.

### 7. Privacy & Autonomy

Freedoms nobody cares for don't stay freedoms for long. From encrypted tools to self-governed institutions, we explore how to protect the ones we have, and claim the ones we're missing.

### 8. More-than-Human

Widening the view beyond ourselves, to rivers, forests, fungi and other neighbours, we ask: who belongs to the "we" that shapes this valley, and how do we listen to those who don't speak our language?

### 9. Mutualism & Solidarity Economies

Nature runs on cooperation, and so could our economy. We turn a summer of ideas into things that last: cooperative housing, commons-based production and jointly managed funds.`,
      category: "2027-edition",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: ["commons-hub-and-hoellental", "2026-edition-archive"],
      videoUrl: null,
      audioUrl: null,
      roomId: "commons-hub",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 0,
      pinY: 0,
      pinZ: 0,
      requiredRole: "viewer",
      stewardContact: "",
      rules: [],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "valleyofcommons-website",
      authorName: "Valley of the Commons",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-commons-hub-and-hoellental",
      slug: "commons-hub-and-hoellental",
      title: "Commons Hub & Höllental",
      summary:
        "Venue: Commons Hub, with versatile event spaces, a fablab, atelier, and outdoor gym. Location: Höllental, just an hour south of Vienna and under two hours from Vienna's international airport by rail.",
      markdownBody: `# Commons Hub & Höllental

## Venue: Commons Hub

As an experimental playground for regenerative systems design, the commons hub explores the liberatory potential of emerging technologies and social techniques that facilitate horizontal communities.

Drawing on years of experience in managing creative chaos, it provides the stability and freedom to let emerging communities bloom. Its facilities – versatile event spaces, a fablab, atelier, and outdoor gym – are complemented by self-organizing practices, gently guiding creative energy into productive flows.

In short, this village does not start from zero. It sprouts from a living, breathing center of the commons movement that offers an economic engine, a platform for entrepreneurship, and a beacon for metamodern thought and praxis.

## Location: Höllental

Just an hour south of Vienna, Höllental closes the gentle Danube basin with a dramatic landscape of high peaks, steep cliffs, and cold rushing streams framed by dense forests. It feels remote, almost untouched, yet remains remarkably accessible: nearly 10 million people live within a three-hour drive, and Vienna's international airport is under two hours away by rail.

Formerly a famed imperial summer retreat and wood-industry hub, the valley spent the last century dormant, its villages slowly decaying.

Recent signs of reversal point to a shift toward outdoor tourism, as hotels renovate and factories close for good. And yet, real estate remains affordable, with many houses and villas still awaiting new purpose.

Adding to its beauty and accessibility, the opportunities on the ground make this valley ideal for building for permanence.`,
      category: "venue-location",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: ["valley-of-the-commons-2027", "2026-edition-archive"],
      videoUrl: null,
      audioUrl: null,
      roomId: "commons-hub",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 0,
      pinY: 0,
      pinZ: 0,
      requiredRole: "viewer",
      stewardContact: "",
      rules: [],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "valleyofcommons-website",
      authorName: "Valley of the Commons",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-2026-edition-archive",
      slug: "2026-edition-archive",
      title: "2026 Edition Archive",
      summary:
        "Archive of the 2026 edition of Valley of the Commons (24 August – 20 September 2026): four immersive modules, collaborators, and community partners.",
      markdownBody: `# Valley of the Commons — 2026 Edition Archive

Archive: the 2026 edition of Valley of the Commons (24 August – 20 September 2026). See the 2027 edition.

A 4-week immersive pop-up community in the valley — where regenerative living, local economics, and deep human connection are practiced, not just preached.

The 2026 edition has ended. Join the newsletter to hear about future events.

## Pop-Up Event to Seed the Valley

4 Weeks · 4 Themed Modules | 24 August 2026 – 20 September 2026 | On-Site Accommodation Included

## Four immersive modules

Each module builds on the last, taking you from theory to practice across the four pillars of a thriving commons.

### FOUNDATIONS — Module 01: Return of the Commons (Aug 24 – Aug 30)

To set the scene, we open with a five-day intensive led by Michel Bauwens and Adam Arvidsson — two of the most insightful and engaging contemporary thinkers on the commons. Expect a wide-ranging journey through history, economics, and social theory, peppered with anecdotes, examples, and hard-won insight. The week moves from grand narrative to grounded orientation: where commoning comes from, why it is resurfacing now, and what it asks of the people who practice it. Through lectures, guided discussion, and long conversations over shared meals, we build a common vocabulary for the weeks ahead — peer production, generative ownership, the partner state, post-capitalist transition. By Saturday you won't just have heard the theory; you'll have argued with it, tested it against your own work, and begun to read the valley itself as a live experiment in the ideas. This is the conceptual ground every later module builds on.

### ECONOMICS — Module 02: Local Production & Value Accounting (Aug 31 – Sep 6)

In the second week we shift from macro-narrative to mechanism: how a village economy could actually function day to day. Through theory sessions and hands-on workshops, participants explore how a global knowledge commons and local production capacity can together sustain a resilient local economy. We dig into cosmo-local manufacturing — design global, produce local — and prototype it in the on-site fablab and atelier. Participants map real material flows, experiment with open-source machines, and confront the hard question every commons economy must answer: how do you account for value that markets ignore? We work through contributory accounting, mutual credit, and complementary currencies not as abstractions but as tools you operate by hand. Expect to leave with a working intuition for designing an economic layer that rewards care, maintenance, and contribution rather than extraction — and a first draft of a ledger for the valley's own emerging economy.

### DESIGN & LIVING — Module 03: Future Living (Sep 7 – Sep 13)

Week three turns toward how we might actually live together — architecturally, legally, ecologically, and socially. We explore cooperative housing concepts, survey the valley's unused buildings, and read the land itself as a site for long-term habitation. Working alongside architects and land-as-commons practitioners, we walk the Höllental site and inventory what is already here: dormant villas, factory shells, water, forest, slope, and light. We sketch retrofit and co-housing scenarios, examine commons-compatible legal wrappers for holding land in trust, and weigh the ecological limits and potentials of the place. The week pairs design-studio energy with fieldwork boots — measuring, drawing, and arguing about thresholds, shared space, and privacy. The outcome is a set of concrete, sited proposals for permanent living in the valley, grounded enough to take to owners, planners, and future residents.

### GOVERNANCE — Module 04: Governance & Funding Models (Sep 14 – Sep 20)

The final week brings everything into the domain of stewardship: how we organize, decide, invest, and protect what we build together. We explore participatory governance frameworks, cooperative legal structures, and long-term investment models. Building on the economy of week two and the design proposals of week three, we move from sketches to a governable structure. We compare sociocratic and assembly-based decision-making, draft cooperative and foundation forms suited to multi-stakeholder stewardship, and design mechanisms for holding shared assets in trust across generations. We also confront funding head-on: blended capital, patient and recoverable finance, community ownership, and the trade-offs each carries for autonomy. The week — and the four weeks — closes by assembling the threads into one coherent proposal for the Valley of the Commons: a place, an economy, a way of living, and a way of deciding, ready to outlast the pop-up that seeded it.

## The Return of the Commons

Across Europe and beyond, digital workers, post-corporate professionals, and remote-friendly entrepreneurs seek grounded, cooperative ways of living, beyond the isolation of the metropolis and the fragility of atomized nomadism.

This turn toward intentional communities is a structural process enabled by remote work, motivated by a longing for connection and nature, and driven by the need to hedge against rising volatility from climate shocks, fragile supply chains, precarious employment, and social or environmental degradation.

As corporate capitalism fails harder and harder, the urgent need for socio-technical systems, resilient enough to endure the coming decades, becomes apparent. The concepts are here, but we need real places, shared practices, and long-term structures to anchor them in daily life. This is why we build the Valley of the Commons.

### Venue: Commons Hub

As an experimental playground for regenerative systems design, the commons hub explores the liberatory potential of emerging technologies and social techniques that facilitate horizontal communities.

Drawing on years of experience in managing creative chaos, it provides the stability and freedom to let emerging communities bloom. Its facilities – versatile event spaces, a fablab, atelier, and outdoor gym – are complemented by self-organizing practices, gently guiding creative energy into productive flows.

In short, this village does not start from zero. It sprouts from a living, breathing center of the commons movement that offers an economic engine, a platform for entrepreneurship, and a beacon for metamodern thought and praxis.

### Location: Höllental

Just an hour south of Vienna, Höllental closes the gentle Danube basin with a dramatic landscape of high peaks, steep cliffs, and cold rushing streams framed by dense forests. It feels remote, almost untouched, yet remains remarkably accessible: nearly 10 million people live within a three-hour drive, and Vienna's international airport is under two hours away by rail.

Formerly a famed imperial summer retreat and wood-industry hub, the valley spent the last century dormant, its villages slowly decaying.

Recent signs of reversal point to a shift toward outdoor tourism, as hotels renovate and factories close for good. And yet, real estate remains affordable, with many houses and villas still awaiting new purpose.

Adding to its beauty and accessibility, the opportunities on the ground make this valley ideal for building for permanence.

## Collaborators

### Adam Arvidsson

Adam Arvidsson is Professor of Sociology of Cultural and Communicative Processes at the Università Federico II di Napoli. His research explores emerging forms of cooperation enabled by digital media and their economic and political potential, with a particular focus on the evolving relationship between capitalism and the commons.

### Charlie Fisher

Charlie works on the practical demonstrations for new affordable housing and commons-based landholding approaches. As a researcher, founder, and project advisor, he ran an architecture practice for a decade, ran the Civic Tech studio at Dark Matter Labs, was a key advisor on large scale new housing developments in England, and was a co-founder of Oasa, a Swiss token-issuer for networked land projects.

### Clara Gromaches

Clara Gromaches is an architect working on housing and land as commons. Her work combines fieldwork and emerging digital technologies to create experimental financial and governance mechanisms that protect and accelerate community-led models of collective ownership and stewardship through Komma.

### Daniel Figueiredo

Daniel manages hospitality at the Commons Hub with a unique blend of practicality, intelligence, and charm. His exceptional problem-solving skills and calm approach to tackling tough situations ground our community on a daily basis, and his positive energy lights our way as we transform our valley.

### Emil Fritsch

Emil, Co-Founder of the Commons Hub, comes from a civil engineering background and has worked in computer vision, started a green tech company, and built validator nodes for the hub. He entered IT during the 2017 neural network chess engine revolution. In 2020, he saw Hirschwangerhof's potential and organized its first event—a 3-week hackathon and retreat—paving the way for the Commons Hub.

### Felix Fritsch

Felix Fritsch, Co-Founder of the Commons Hub and Crypto Commons Association, combines expertise in political and economic theory with a passion for community organizing. Completed his PhD on The Emergence of the Crypto Commons.

### Jeff Emmett

Jeff is an engineer of the commons, spreading hyphae of new tooling underground in order to compost extractive systems into cooperative infrastructure. Currently tending the digital mycelium beneath the Valley.

### Koss

Koss is the Lead Gardener at Invisible Garden and runs Ecosystem & Community Growth at Swarm. With a mixed background across the arts, grassroots activism, policy/gov relations, Koss is generally curious about our expansion as a multi-planetary civilization and a long time supporter of the Commons Hub.

### Lorenzo Patuzzo

Lorenzo Patuzzo is a Creative Technologist and a Social Entrepreneur. He is part of AKASHA Foundation and Founder of AKASHA Hub, Hubs Network and Green City Lab, promoting collaboration, decentralization and open source philosophy, and facilitating local collaborative projects for social good and for the environment. He has been working in different sectors varying from industrial design, cinema, architecture and distributed global digital infrastructures since 2013. He is now focusing on a network of collaborative R+D places for society improvement as a path towards a coherent and self-managed society.

### Michel Bauwens

Michel Bauwens, founder of p2pfoundation & FairCoop, is a Belgian political theorist, writer, and conference speaker on the subjects of technology, culture and business innovation.

### Nena Jain

Nena brings experience working at the Regen Foundation and ongoing stewardship of the Ecological Institutions research body with River Computer. Her work focuses on systems thinking, operational protocols, and building coherence across distributed, multi-stakeholder environments.

### Rashmi Abbigeri

Rashmi Abbigeri is a research engineer at MetaGov working on grant analytics through Open Grants. Her work emphasizes the development of AI-ready datasets, a critical factor for the sustainable scaling of beneficial AI systems across different sectors.

### Stefan Schütz

Stefan is a collaborative economy practitioner and former chairman of Chiemgauer Regiogeld, Germany's oldest regional currency project. After 20 years in the project, he is now building a fab lab to explore local production in practice.

### Una Wang

Una Wang researches machine agency, decentralized governance, and cyber-physical systems in the built environment as a Civil Engineering PhD candidate at ETH Zurich. Her work bridges blockchain technology, autonomous systems, and regenerative systems, exploring how these technologies can transform ownership and governance in physical infrastructure. She led research projects no1s1, co-founded DaoSuisse and Zuitzerland, and advises startups on blockchain integration and decentralized infrastructure.

### Veronica

Veronica keeps organizing pop-up cities despite continuously declaring she is not an event organizer, and previously organized ZuVillage Georgia in 2024 and Zuitzerland in 2025. Her background and passions span education technology, artificial intelligence, decentralized technologies, individual and collective optimization, and truth seeking.

## Community Partners

- Hubs Network
- Invisible Garden
- Understories
- P2P Foundation
- Crypto Commons Association
- Collaborative Finance
- Akasha Hub
- dOrg
- FarmLab
- MycoStack
- Polis Labs
- zkNetwork`,
      category: "2026-archive",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: ["commons-hub-and-hoellental", "the-valley-is-starting-to-take-shape"],
      videoUrl: null,
      audioUrl: null,
      roomId: "hoellental",
      locationMode: "outdoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 0,
      pinY: 0,
      pinZ: 13,
      requiredRole: "viewer",
      stewardContact: "",
      rules: [],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "valleyofcommons-website",
      authorName: "Valley of the Commons",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-the-valley-is-starting-to-take-shape",
      slug: "the-valley-is-starting-to-take-shape",
      title: "The Valley Is Starting to Take Shape",
      summary:
        "May 6, 2026 update: people, partners, local allies, and possible buildings — the Valley is no longer only conceptual. Plus a whole summer of events leading up to August. Early bird closes 15 May.",
      markdownBody: `# The Valley Is Starting to Take Shape

**May 6, 2026 · Valley of the Commons**

People, partners, local allies, and possible buildings — the Valley is no longer only conceptual. Plus a whole summer of events leading up to August. Early bird closes 15 May.

Three years ago, the idea behind Valley of the Commons was a vague dream: we wondered, how could the commons hub become the seed of something larger — a living, place-based experiment for commons, technology, culture, and new forms of shared life?

**Commoners of the World, unite!**

Late last year, inspired by the growing world of pop-up villages, that dream slowly turned into a more concrete proposal: to organize a four-week pop-up village as a first step toward permanence.

Now, the layers are starting to appear.

People. Partners. Local allies. Possible buildings. Pre-events. Research questions. Workshop infrastructure. The first outlines of what could happen after the pop-up itself.

More than 20 people are already committed or involved across the team, collaborators, and participants. Our excitement is no longer only conceptual — this thing is starting to feel real.

> **Early bird tickets, 40% off the standard price, are available until 15 May, 23:59 CEST.**

Before the deadline closes, here is a wider update on what is taking shape.

## Many hands make light work

The first visioning around Valley of the Commons was carried out by Felix, Koss, Veronica, and later Rashmi. Over the last few months, three more people have joined, each contributing essential skills.

**Nena** is taking on project management, helping us hold the growing complexity of the event. She brings the structure that keeps our productive chaos from consuming us.

**Jeff** joins as our automation wizard, casting admin spells and supporting our digital marketing campaign with strategy and foresight.

**Stefan** is contributing to the cosmo-local production thread, while bridging to German-speaking intentional community and collaborative economy networks.

## Polis Labs and the listening layer

We are also happy to welcome Polis Labs among our community partners.

Polis Labs works on the human layer of decentralized communities: how groups coordinate, govern themselves, resolve conflict, and build structures that can endure.

During Valley, they will help us add a listening and research layer through focus groups and surveys with participants and locals — exploring who is gathering, what people are looking for, what blocks longer-term commitment, and how governance or coordination mechanisms are actually experienced once people live and work together.

If Valley is about translating decentralized communities into place-based life, we should study what happens between people when they try.

## Hubs Network is showing up for real

Hubs Network is supporting Valley of the Commons as our first sponsor. But the relationship has already gone far beyond logo support.

This spring, three members of their core team joined Hack the Hub. Their founder, Lorenzo, stayed for a full month and helped transform our workshop from chaotic storage into functioning infrastructure. They brought time, tools, money, and care — exactly the kind of support that matters most in a place like this.

The workshop is turning from storage chaos into an actual shared infrastructure.

As a member of Hubs Network, commons hub is also becoming part of a wider ecosystem of hubs: places experimenting with community-based learning, shared infrastructure, and civic resilience. Slowly, we are weaving ourselves into a broader landscape of transition infrastructure.

## Local allies in the valley

One of the most encouraging developments has been local.

We increasingly find people in the valley who are curious about the international, creative energy gathering around the commons hub — not as something alien to the village and its way of life, but as something adding to it, growing with it.

The Verschönerungsverein Hirschwang ("beautification society") has welcomed our initiative and offered to host a session on local history, prevalent dynamics, and future perspectives during Valley of the Commons.

Various neighbors have started coming by more regularly, with some bearing gifts, some wanting to use our tools, and others just being curious about what exactly is happening in their old inn, where many have spent more nights than they can remember.

The pollination is starting to work in both directions. We are not only operating in the village. Slowly, we are becoming part of it.

## Buildings make permanence less abstract

The long-term question is also becoming more concrete. Over the last few months, we have found a number of potential sites to establish the first co-livings:

- **A nearby house next to commons hub** has recently been put on sale, with three flats, three studios, and further development potential.
- **A historic mansion within walking distance** has opened a promising conversation with values-aligned owners who are looking to carry on their communal living vision.
- **In a nearby alpine village, a former hotel** with ample rooms and common spaces invites bigger dreams of a digital nomad base — repurposing existing alpine hospitality infrastructure for new forms of work, life, and community.

While all but certain, these case studies showcase potential, each suiting different types of collective living. They turn "permanence" from a nice word into actual possibilities and challenges: walls, roofs, renovation needs, owners, price tags, funding sources, friendships, lifestyles, and governance.

A core group in our community is already beginning to explore whether one of these paths could become a first communal home. The question is no longer only: *"Could this valley hold a village?"* Instead, we ask: *"Who is ready to help make one real?"*

## The whole summer ahead

Valley will not suddenly begin in August. We have a whole summer of events ahead, each refining a different set of themes, relationships, and practices that feed the bigger vision:

- **WorldPlay** / 06–14 June / hyperstitious play, narrative, and worldbuilding
- **Collaborative Finance** / 21–28 June / cooperative and regenerative finance
- **AI Summer Camp** / 03–12 July, TBA / AI strengthening human communities
- **Crypto Commons Gathering** / 16–22 August / imagining a postcapitalist future

So if you can't wait for Valley, come out and play already. The road there is getting crowded in the best way.

## Where to meet us next

If you are at ETH Prague this week, come visit us at our community booth.

We will also host a **Cosmolocal Roads X Space on 13 May** featuring Michel Bauwens and other popup village organizers in conversation about the Valley, cosmo-local production, and the road from temporary gatherings to more permanent places.

## Join before early bird closes

Valley of the Commons runs from **24 August to 20 September 2026** at the commons hub in Reichenau an der Rax, Lower Austria.

Early bird tickets are available until **15 May, 23:59 CEST**.

If our vision speaks to you, now is the moment to step into it.`,
      category: "updates",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: ["2026-edition-archive", "sponsorships-2026"],
      videoUrl: null,
      audioUrl: null,
      roomId: "hoellental",
      locationMode: "outdoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 0,
      pinY: 0,
      pinZ: 13,
      requiredRole: "viewer",
      stewardContact: "",
      rules: [],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "valleyofcommons-website",
      authorName: "Valley of the Commons",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-sponsorships-2026",
      slug: "sponsorships-2026",
      title: "Sponsorships (2026 Edition)",
      summary:
        "Sponsorship tiers for the 2026 edition: Friend of the Commons, Symbiont Supporter, Spore Partner, and Mycelium Partner. Every tier is customizable.",
      markdownBody: `# Sponsorship Tiers

**Aug 24 – Sep 20, 2026 · Höllental, Austrian Alps**

Support the commons and gain visibility with a community of practitioners, researchers, and builders shaping life beyond extractive systems.

## Friend of the Commons — €1,000

Unlimited spots

- Ticket Voucher: €250
- Visibility: Name on sponsor list
- Public Gratitude: Social media recognition

## Symbiont Supporter — €2,500

10 spots

- Ticket Voucher: €625
- Visibility: Small logo on website
- Public Gratitude: Social media recognition
- Stage Access: 25 min exclusive session (no competing sessions)

## Spore Partner — €5,000

5 spots

- Ticket Voucher: €1,250
- Visibility: Mid-sized logo on website & signage
- Public Gratitude: Social media recognition + naming in opening & closing ceremony
- Stage Access: 45 min exclusive session
- Video Assets: Short clip for your socials

## Mycelium Partner — €10,000

3 spots

- Ticket Voucher: €2,500
- Visibility: Central logo on website & signage
- Public Gratitude: Social media recognition + naming in opening & closing ceremony
- Stage Access: 2× 45 min exclusive session
- Video Assets: Extended feature
- Branded Handouts: Cosmo-local gimmicks* produced in our fablab

\* Customized to your specific needs

## Interested in sponsoring?

We'd love to discuss how we can work together. Every tier is customizable.

team@valleyofthecommons.com`,
      category: "updates",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: ["2026-edition-archive", "the-valley-is-starting-to-take-shape"],
      videoUrl: null,
      audioUrl: null,
      roomId: "commons-hub",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 0,
      pinY: 0,
      pinZ: 0,
      requiredRole: "viewer",
      stewardContact: "",
      rules: [],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "valleyofcommons-website",
      authorName: "Valley of the Commons",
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
