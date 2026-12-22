import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import type { HubRole } from "./types";

type Db = InstanceType<typeof Database>;

export type LocationMode = "indoor" | "outdoor";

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
  status: string;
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
  status?: string;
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
  roomId?: string;
  status?: string;
}

export function getDataDir(): string {
  const configured = process.env.DATA_DIR?.trim();
  const dir = configured ? path.resolve(configured) : path.join(process.cwd(), "data");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, "uploads"), { recursive: true });
  return dir;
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
  status: string;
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
    status: row.status,
    roomId: row.room_id,
    locationMode: row.location_mode === "outdoor" ? "outdoor" : "indoor",
    lat: row.lat,
    lng: row.lng,
    altitude: row.altitude,
    heading: row.heading,
    pinX: row.pin_x,
    pinY: row.pin_y,
    pinZ: row.pin_z,
    requiredRole: (["viewer", "member", "host", "admin"].includes(row.required_role)
      ? row.required_role
      : "viewer") as HubRole,
    stewardContact: row.steward_contact,
    rules: parseStringArray(row.rules_json),
    media: parseJsonArray<WikiMedia>(row.media_json),
    highlights: parseJsonArray<WikiHighlight>(row.highlights_json),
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
    name: "Main Hall",
    floor: 0,
    zoneType: "indoor",
    description: "Open presentation and demo space with the main stage, AV rig, and community boards.",
    x: -4.5,
    y: 0,
    z: -3.5,
    width: 7,
    depth: 6,
    color: "#3b82f6",
    scanGlbUrl: null,
  },
  {
    id: "hardware-lab",
    name: "Hardware Lab",
    floor: 0,
    zoneType: "indoor",
    description: "Soldering benches, 3D printers, oscilloscopes, and component storage.",
    x: 4.0,
    y: 0,
    z: -3.5,
    width: 6.5,
    depth: 6,
    color: "#f59e0b",
    scanGlbUrl: null,
  },
  {
    id: "kitchen-coffee",
    name: "Kitchen & Coffee Bar",
    floor: 0,
    zoneType: "indoor",
    description: "Shared kitchen, espresso bar, fridge, and dishwashing station.",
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
    name: "Quiet Co-working",
    floor: 1,
    zoneType: "indoor",
    description: "Upstairs focus area with hot desks, phone booth, and reading nook.",
    x: 4.0,
    y: 3.4,
    z: 3.8,
    width: 6.5,
    depth: 5,
    color: "#8b5cf6",
    scanGlbUrl: null,
  },
  {
    id: "outdoor-courtyard",
    name: "Outdoor Courtyard",
    floor: 0,
    zoneType: "outdoor",
    description: "Garden courtyard with bike racks, picnic tables, and the sunset BBQ grill.",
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
      id: "page-espresso-machine-coffee-bar",
      slug: "espresso-machine-coffee-bar",
      title: "Espresso Machine & Coffee Bar",
      summary:
        "How to pull a clean shot, steam milk, and leave the coffee bar ready for the next member.",
      markdownBody: `# Espresso Machine & Coffee Bar

The coffee bar sits along the north wall of the Kitchen & Coffee Bar. It is a dual-boiler machine with a shared grinder and a separate kettle for tea.

## Quick start

1. Check that the water reservoir is at least half full.
2. Switch the machine on at the red rocker next to the grinder. It reaches temperature in about 12 minutes.
3. Grind into the basket, tamp level, and lock the portafilter into the group head.
4. Pull a shot (target ~28 seconds for a double).
5. Knock the puck into the knock box and wipe the steam wand after use.

## House rules

- Grinder setting is marked with a green tape line — please do not adjust unless you are dialling in a fresh bag.
- Use the labelled oat milk for guests; dairy milk stays on the lower shelf.
- Log the bean bag on the clipboard when you open a new one.
- Clean the drip tray before you leave; the closing steward runs a full backflush on Sundays.

## Supplies

Filters, descaler, and spare baskets are in the top cabinet. Tell the kitchen steward when beans are down to the last quarter bag.`,
      category: "equipment",
      status: "published",
      roomId: "kitchen-coffee",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -4.2,
      pinY: 0.9,
      pinZ: 4.1,
      requiredRole: "member",
      stewardContact: "kitchen@hackthehub.local",
      rules: [
        "Turn off the machine after 21:00 or when leaving the floor empty.",
        "Do not adjust the grinder setting.",
        "Clean the steam wand and drip tray after every use.",
      ],
      media: [],
      highlights: [
        {
          start_sec: 0,
          end_sec: 18,
          label: "Machine overview",
          note: "Power switch, water reservoir, and grinder layout.",
          box_2d: [120, 80, 640, 420],
        },
        {
          start_sec: 19,
          end_sec: 52,
          label: "Dialling in a shot",
          note: "Dose, tamp, and pull timing.",
          box_2d: [200, 160, 700, 500],
        },
      ],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-hardware-lab-soldering-3d-printers",
      slug: "hardware-lab-soldering-3d-printers",
      title: "Hardware Lab: Soldering & 3D Printers",
      summary:
        "Workbench safety, soldering station setup, filament storage, and print-farm booking.",
      markdownBody: `# Hardware Lab: Soldering & 3D Printers

The Hardware Lab has four soldering stations, two fume extractors, an oscilloscope bench, and three FDM printers (two Bambu Lab P1S and one Prusa MK4).

## Soldering stations

- Use the fume extractor and safety glasses whenever the iron is hot.
- Set the iron to 350 °C for leaded solder and 370 °C for lead-free; do not exceed 400 °C.
- Tin the tip before returning it to the holder and switch the station off when finished.
- Lead-free solder lives in the blue spool holder; leaded solder is in the sealed grey drawer.

## 3D printers

- Slice with the shared "Hub PLA" profile unless the page says otherwise.
- Dry PETG is stored in the sealed box under the printers; log humidity on the whiteboard.
- Maximum unattended overnight print is 6 hours and must be started before 22:00.
- Remove purge lines and brims from the build plate before you leave.

## Bookings

Reserve time on the lab calendar pinned to the door. The lab is not available during scheduled workshops unless a steward has opened it.`,
      category: "equipment",
      status: "published",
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
      stewardContact: "hardware@hackthehub.local",
      rules: [
        "Safety glasses and fume extraction are mandatory at soldering benches.",
        "Never leave a soldering iron unattended while powered on.",
        "Overnight 3D prints must be under 6 hours and started before 22:00.",
        "Return tools to the shadow board after use.",
      ],
      media: [],
      highlights: [
        {
          start_sec: 0,
          end_sec: 25,
          label: "Bench safety",
          note: "Safety glasses, fume extractor, and ESD mat.",
          box_2d: [90, 110, 580, 410],
        },
        {
          start_sec: 26,
          end_sec: 64,
          label: "Soldering temperature",
          note: "Setting 350–370 °C and tinning the tip.",
          box_2d: [180, 140, 690, 470],
        },
        {
          start_sec: 65,
          end_sec: 112,
          label: "Starting a 3D print",
          note: "Loading PLA, checking the build plate, and slicing.",
          box_2d: [140, 100, 720, 520],
        },
      ],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-main-hall-av-demo-stage",
      slug: "main-hall-av-demo-stage",
      title: "Main Hall AV & Demo Stage",
      summary:
        "Inputs, projector controls, wireless mics, and booking the stage for demos and talks.",
      markdownBody: `# Main Hall AV & Demo Stage

The Main Hall stage seats 60 people and is used for Thursday showcase demos, community lightning talks, and workshops.

## Connecting a laptop

- HDMI and USB-C adapters are tethered to the lectern; the USB-C port also charges a laptop at 60 W.
- The projector is controlled by the wall panel labelled "Screen". Use input 2 for the lectern and input 3 for the external HDMI cable.
- Audio follows HDMI. For separate audio, plug into the 3.5 mm jack on the wall plate and switch the mixer to "Line in".

## Microphones

- There are two handheld wireless mics and one clip-on lavalier in the charging dock.
- Mics 1 and 2 are labelled on the mixer; keep gain below the yellow zone.
- Return mics to the dock after the session.

## Stage etiquette

- Booking requests go through the stewards at least 24 hours before an event.
- Leave the stage clear of cables at the end of talks; coil them on the blue hook behind the curtain.
- The last person out should switch the projector off with the wall panel, not by unplugging power.`,
      category: "space",
      status: "published",
      roomId: "main-hall",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: -4.5,
      pinY: 0.4,
      pinZ: -5.2,
      requiredRole: "viewer",
      stewardContact: "events@hackthehub.local",
      rules: [
        "Book the stage at least 24 hours in advance for talks or workshops.",
        "Power down the projector via the wall panel after use.",
        "Return wireless microphones to the charging dock.",
      ],
      media: [],
      highlights: [
        {
          start_sec: 0,
          end_sec: 22,
          label: "Lectern connections",
          note: "HDMI, USB-C, and audio inputs.",
          box_2d: [330, 180, 760, 500],
        },
        {
          start_sec: 23,
          end_sec: 58,
          label: "Mixer and mics",
          note: "Mic channels, gain staging, and dock return.",
          box_2d: [210, 130, 680, 460],
        },
      ],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-quiet-coworking-focus-rules",
      slug: "quiet-coworking-focus-rules",
      title: "Quiet Co-working Focus Rules",
      summary:
        "The upstairs quiet zone: calls, headphone etiquette, desk booking, and phone booth use.",
      markdownBody: `# Quiet Co-working Focus Rules

The upstairs co-working room is a shared focus space. Treat it like a library: quiet conversation is fine, but calls and meetings belong in the phone booth or the courtyard.

## Focus rules

1. Take voice and video calls in the phone booth beside the stairs or outside in the courtyard.
2. Use headphones for anything with sound — music, video, or notifications.
3. Keep phone conversations brief and step into the hallway if they run longer than a minute.
4. Hot desks are first-come, first-served; leave a desk after 30 minutes idle so others can use it.
5. Meetings of three or more people should use the Main Hall or courtyard instead.

## Around the space

- The reading nook in the corner is for silent reading and pairing without screens.
- Standing desks are along the window wall; one monitor is shared via the mounted Mini-PC.
- Whiteboards are wiped clean at the end of the day.

If someone is being disruptive, ping the community steward rather than confronting them directly.`,
      category: "rule",
      status: "published",
      roomId: "quiet-coworking",
      locationMode: "indoor",
      lat: null,
      lng: null,
      altitude: null,
      heading: null,
      pinX: 4.1,
      pinY: 3.6,
      pinZ: 3.6,
      requiredRole: "member",
      stewardContact: "community@hackthehub.local",
      rules: [
        "Calls and meetings belong in the phone booth or courtyard, not at hot desks.",
        "Headphones are required for any audio.",
        "Leave a hot desk after 30 minutes idle.",
        "Wipe whiteboards clean before leaving.",
      ],
      media: [],
      highlights: [
        {
          start_sec: 0,
          end_sec: 20,
          label: "Quiet zone boundaries",
          note: "Where the focus area starts on the first floor.",
          box_2d: [100, 60, 620, 380],
        },
        {
          start_sec: 21,
          end_sec: 55,
          label: "Phone booth",
          note: "Location and ventilation of the booth.",
          box_2d: [260, 120, 700, 470],
        },
      ],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-courtyard-bikes-and-sunset-bbq",
      slug: "courtyard-bikes-and-sunset-bbq",
      title: "Courtyard Bikes & Sunset BBQ",
      summary:
        "Bike parking, courtyard opening hours, and how to run the Thursday sunset BBQ safely.",
      markdownBody: `# Courtyard Bikes & Sunset BBQ

The Outdoor Courtyard is open to members from 07:00 to 22:00 and hosts the Thursday sunset BBQ during the warmer months. The exact map pin is at latitude 48.2082, longitude 16.3738.

## Bikes

- Use the covered racks along the east wall; cargo bikes can use the two long racks by the gate.
- Do not lock bikes to the picnic tables, planters, or the gate itself.
- Bring bikes inside only for repairs in the Hardware Lab, never overnight.

## Sunset BBQ (Thursdays)

- The grill is stored under the tarp beside the herb beds. Wheel it to the marked concrete pad away from the trees.
- Open the gas valve slowly, ignite with the push button, and never walk away from a lit grill.
- Keep a fire extinguisher within arm's reach (mounted by the courtyard door).
- Vegan and veggie options go on the upper rack; use tongs from the labelled hooks.
- Close the gas valve at the bottle after cooking and let the grill cool completely before covering.

## Weather

If it rains, the BBQ moves to the covered walkway by the Main Hall entrance. The courtyard is closed during storms due to falling branches.`,
      category: "activity-outside",
      status: "published",
      roomId: "outdoor-courtyard",
      locationMode: "outdoor",
      lat: 48.2082,
      lng: 16.3738,
      altitude: 171,
      heading: 0,
      pinX: -0.25,
      pinY: 0,
      pinZ: 10.2,
      requiredRole: "viewer",
      stewardContact: "courtyard@hackthehub.local",
      rules: [
        "Courtyard opens 07:00–22:00 for members.",
        "Never leave a lit grill unattended.",
        "Close the gas bottle after cooking and let the grill cool before covering.",
        "Lock bikes only to the designated racks.",
      ],
      media: [],
      highlights: [
        {
          start_sec: 0,
          end_sec: 24,
          label: "Bike racks",
          note: "Covered racks along the east wall.",
          box_2d: [140, 90, 610, 400],
        },
        {
          start_sec: 25,
          end_sec: 68,
          label: "Lighting the BBQ",
          note: "Concrete pad, gas valve, and safety distance.",
          box_2d: [220, 150, 730, 510],
        },
        {
          start_sec: 69,
          end_sec: 102,
          label: "Packing down",
          note: "Gas off, cool-down, and tarp cover.",
          box_2d: [180, 120, 690, 460],
        },
      ],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function insertPageRow(db: Db, page: WikiPage): void {
  db.prepare(
    `INSERT INTO wiki_pages (
      id, slug, title, summary, markdown_body, category, status, room_id,
      location_mode, lat, lng, altitude, heading, pin_x, pin_y, pin_z,
      required_role, steward_contact, rules_json, media_json, highlights_json,
      author_pubkey, author_name, created_at, updated_at
    ) VALUES (
      @id, @slug, @title, @summary, @markdownBody, @category, @status, @roomId,
      @locationMode, @lat, @lng, @altitude, @heading, @pinX, @pinY, @pinZ,
      @requiredRole, @stewardContact, @rulesJson, @mediaJson, @highlightsJson,
      @authorPubkey, @authorName, @createdAt, @updatedAt
    )`,
  ).run({
    id: page.id,
    slug: page.slug,
    title: page.title,
    summary: page.summary,
    markdownBody: page.markdownBody,
    category: page.category,
    status: page.status,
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
}

function seedDatabase(db: Db): void {
  const roomCount = (db.prepare("SELECT COUNT(*) AS count FROM rooms").get() as { count: number }).count;
  if (roomCount === 0) {
    const insertRoom = db.prepare(
      `INSERT INTO rooms (id, name, floor, zone_type, description, x, y, z, width, depth, color, scan_glb_url)
       VALUES (@id, @name, @floor, @zoneType, @description, @x, @y, @z, @width, @depth, @color, @scanGlbUrl)`,
    );
    const insertMany = db.transaction((rooms: Room[]) => {
      for (const room of rooms) insertRoom.run(room);
    });
    insertMany(SEED_ROOMS);
  }

  const pageCount = (
    db.prepare("SELECT COUNT(*) AS count FROM wiki_pages").get() as { count: number }
  ).count;
  if (pageCount === 0) {
    const now = new Date().toISOString();
    const pages = seedPages(now);
    const insertAll = db.transaction((items: WikiPage[]) => {
      for (const page of items) {
        insertPageRow(db, page);
        insertRevisionRow(db, page, 1, page.authorPubkey, page.authorName, page.createdAt);
      }
    });
    insertAll(pages);
  }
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

  return next;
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
  if (filters.roomId) {
    where.push("room_id = ?");
    params.push(filters.roomId);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }

  const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const rows = getDb()
    .prepare(`SELECT * FROM wiki_pages ${clause} ORDER BY updated_at DESC, title ASC`)
    .all(...params) as PageRow[];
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
    status: input.status ?? "published",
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
        category = @category, status = @status, room_id = @roomId, location_mode = @locationMode,
        lat = @lat, lng = @lng, altitude = @altitude, heading = @heading,
        pin_x = @pinX, pin_y = @pinY, pin_z = @pinZ, required_role = @requiredRole,
        steward_contact = @stewardContact, rules_json = @rulesJson, media_json = @mediaJson,
        highlights_json = @highlightsJson, author_pubkey = @authorPubkey, author_name = @authorName,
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
      authorPubkey: next.authorPubkey,
      authorName: next.authorName,
      updatedAt: next.updatedAt,
    });
    insertRevisionRow(db, next, nextVersion, authorPubkey, authorName, now);
  });
  update();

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
