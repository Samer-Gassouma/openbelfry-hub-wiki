import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import type { HubRole } from "./types";

type Db = InstanceType<typeof Database>;

export type LocationMode = "indoor" | "outdoor";

export type EntryType = "wiki" | "blog" | "thread";

export const ENTRY_TYPES: readonly EntryType[] = ["wiki", "blog", "thread"] as const;

export function isEntryType(value: unknown): value is EntryType {
  return typeof value === "string" && (ENTRY_TYPES as readonly string[]).includes(value);
}

function normalizeEntryType(value: unknown): EntryType {
  return isEntryType(value) ? value : "wiki";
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
  roomId?: string;
  status?: string;
  entryType?: EntryType;
  parentSlug?: string | null;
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
    requiredRole: (["viewer", "member", "host", "admin"].includes(row.required_role)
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
    name: "Main Hall",
    floor: 0,
    zoneType: "indoor",
    description: "Open presentation and demo stage with seating for 60, the AV rig, and community boards.",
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
    description: "Soldering benches with fume extraction, three 3D printers, test equipment, and component storage.",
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
    description: "Shared kitchen, espresso bar, house grinder, fridge, and dishwashing station.",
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
    description: "Upstairs focus area with monitor desks, two bookable call booths, and a reading nook.",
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
    description: "Garden courtyard with bike racks, picnic tables, rooftop access, and the sunset BBQ grill.",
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
      id: "page-welcome-to-the-hub",
      slug: "welcome-to-the-hub",
      title: "Welcome to the Hub",
      summary:
        "Start here: Wi-Fi and door access, a floor-by-floor tour of Hack the Hub, and how to contribute to this community wiki.",
      markdownBody: `Hack the Hub is a shared community workspace spread across two floors and a garden courtyard. This guide covers the basics you need for a great first visit — getting online, getting in, finding each room, and helping keep this wiki useful.

## Getting connected

### Wi-Fi
Connect to \`HackTheHub\` with the password written on the chalkboard beside the espresso bar. Guests can use \`HackTheHub-Guest\`, which is rate-limited and asks for a code from the front desk. Wired Ethernet and an open guest outlet live under the tables in the Main Hall if you need a stable connection for a demo.

### Door access
The street entrance and the courtyard gate use your Belfry pass. Scan at the reader and wait for the green light before pulling the door. The building is open to members from 07:00 to 23:00; hosts can approve after-hours access for events. Never prop the street door open, and always pull it fully shut behind you.

### Finding your way around
- **Ground floor** — Main Hall and demo stage at the north end, Hardware Lab to the east, Kitchen & Coffee Bar to the west, and the Outdoor Courtyard through the back doors.
- **First floor** — Quiet Coworking, monitor desks, and two bookable call booths up the main stairs.
- **Rooftop access** — through the east stairwell off the courtyard, weather permitting.
- Room pages on this wiki list their pin on the map and the steward to contact if something is wrong.

## Using the wiki

### Reading and searching
Every published guide is readable by anyone with a Belfry sign-in (the \`viewer\` role). Use the search box on the Explore page to search semantically — try phrases like "backflush the espresso machine" or "book a call booth". Each page has a contents list on the right so you can jump straight to a section.

### Contributing
Members and hosts can create and edit guides. Click **Create** in the navigation bar, choose a category and the room the guide belongs to, and write in plain Markdown. Use \`##\` for main sections and \`###\` for subsections so the contents list stays tidy. Keep rules short and actionable, and name the steward who can answer questions.

### Reporting problems
Spotted an out-of-date rule, a broken link, or a hazard? Ping \`@hub-hosts\` in the community chat or leave a note in the steward log at the front desk. For urgent safety issues, contact a host on duty immediately rather than editing the page alone.`,
      category: "guide",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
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
      stewardContact: "@hub-hosts",
      rules: [
        "Sign in with Belfry before using shared space or equipment.",
        "Scan your pass at the reader and never prop the street door open.",
        "Treat every room like a shared library — leave it cleaner than you found it.",
        "Ping @hub-hosts if something is broken, missing, or unsafe.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-espresso-machine-coffee-bar",
      slug: "espresso-machine-coffee-bar",
      title: "Espresso Machine & Coffee Bar",
      summary:
        "How to start the bar, pull a clean shot, steam milk, backflush the group head, and keep beans and milk stocked.",
      markdownBody: `The coffee bar runs along the north wall of the Kitchen & Coffee Bar. It pairs a dual-boiler espresso machine with a shared grinder, a kettle for tea, and a small milk fridge. Anyone with a Belfry sign-in may use it — please leave it ready for the next person.

## Starting up

### Water and power
Check that the water reservoir is at least half full and use the filtered tap beside the sink to top it up. Flip the red rocker switch beside the grinder and give the machine about 12 minutes to come to temperature. The pressure gauge should settle in the green band before you pull a shot.

### Checking the grinder
The grinder is dialled in for the current house beans and marked with a green tape line. Do not move the collar unless you are dialling in a brand-new bag, and write the new setting on the whiteboard if you do.

## Pulling a shot

### Dose and tamp
Weigh 18 g of ground coffee into the double basket, level the bed with your finger, and tamp straight down with steady pressure. Wipe the rim and lock the portafilter firmly into the group head.

### Timing the extraction
Start the shot and aim for roughly 28–32 seconds and about 36 g of espresso out for a double. If it runs fast and tastes sour, grind finer; if it chokes and tastes bitter, grind coarser. Tap the puck into the knock box, rinse the basket, and wipe the group head.

## Steaming milk

### Pitcher and temperature
Fill a cold pitcher about one-third full, purge the steam wand for a second, and start steaming with the tip just under the surface to stretch the milk. Roll the pitcher to incorporate the foam and stop at 60–65 °C — never let it boil. Wipe the wand with a damp cloth and give a short purge after every use.

## Cleaning and backflushing

### After every use
Knock out the puck, rinse the basket and portafilter, wipe the steam wand and drip tray, and return the tamper and cloth to the bar. If you spill milk, clean it immediately so it does not bake onto the counter.

### Weekly backflush
Each Sunday the closing steward runs a detergent backflush with the blind basket and a daily water rinse is enough on other days. If you want to learn the routine, ask \`@barista-steward\` for a two-minute walkthrough.

## Restocking beans and milk

### Beans
Keep unopened bags sealed in the drawer under the grinder and note the roast date on the clipboard when you open a new bag. When only the last quarter bag remains, message \`@barista-steward\` so a replacement is ordered before the weekend.

### Milk
Oat milk on the labelled upper shelf is for guests and anyone who prefers it; dairy milk stays on the lower shelf. Rotate stock so the oldest carton is used first, and discard anything past its date. Refill the kettle and wipe the counter before you leave.`,
      category: "equipment",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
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
      stewardContact: "@barista-steward",
      rules: [
        "Do not adjust the grinder unless dialling in a fresh bag of beans.",
        "Clean the steam wand, basket, and drip tray after every use.",
        "Aim for 18 g in, ~36 g out in 28–32 seconds for a double shot.",
        "Log each new bean bag on the clipboard and flag the last bag.",
        "Turn off the machine after 21:00 or when the floor is left empty.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-hardware-lab-soldering-3d-printers",
      slug: "hardware-lab-soldering-3d-printers",
      title: "Hardware Lab & 3D Printers",
      summary:
        "Soldering bench setup and temperatures, fume extraction, the 3D printer queue, filament logging, and tool return.",
      markdownBody: `The Hardware Lab has four soldering stations, two fume extractors, an oscilloscope bench, and three FDM printers — two Bambu Lab P1S units and one Prusa MK4. Members who have completed a bench induction may use the room; ask \`@lab-host\` if you need a walkthrough.

## Soldering stations

### Safety setup
Put on safety glasses and turn on the fume extractor before heating an iron. Work on the ESD mat, keep drinks off the bench, and clear paper and packaging away from hot tips. If you are unsure which iron or tip to use, pick the medium chisel tip for wires and the fine conical tip for boards.

### Temperature guide
Set the station to 350 °C for leaded solder and 370 °C for lead-free solder; never exceed 400 °C. Tin the tip with a little solder before starting and again before returning the iron to its stand. Switch the station off at the wall when you finish — never leave a powered iron unattended.

### Solder and supplies
Lead-free solder lives in the blue spool holder and leaded solder is sealed in the grey drawer. Heat-shrink, flux, braid, and spare tips are in the labelled drawers under the bench. Return anything you borrow so the next member can find it.

## Fume extraction

### Using the extractor
Position the extractor hood about 15 cm from the joint, on the side away from your face, so smoke is pulled away from you. Check that the airflow indicator ribbon moves before you start. Leave the fan running for two minutes after the last joint to clear residual smoke.

### Filters and maintenance
Report a clogged filter or a noisy fan to \`@lab-host\` and note it on the maintenance tag. Do not remove or tape over the filters. If the extractor fails, stop soldering and move the work to another station.

## 3D printer queue

### Selecting a printer
Slice with the shared \`Hub PLA\` profile unless the guide for your material says otherwise. The two Bambu P1S printers are best for quick PLA parts; the Prusa MK4 is reserved for flexibles, PETG, and jobs that need a textured sheet.

### Booking the queue
Reserve a printer on the lab calendar before you slice, and cancel promptly if your plans change. Peak slots are limited to two hours, and you should stay for the first layer whenever you can. Remove purge lines, skirts, and brims from the plate before you leave.

### Overnight prints
Unattended overnight prints must be under six hours and started before 22:00. Check the first layer in person before you walk away, and only run PLA or PETG overnight — no ABS or harsh materials.

## Filament logging

### Spools and storage
Open spools go back into the sealed dry box under the printers, and unopened spools stay on the top shelf. Note the humidity reading from the hygrometer on the whiteboard each morning. PETG should always return to a sealed box with desiccant.

### Logging usage
When you start a print, write the spool ID, printer, and estimated grams on the whiteboard queue log. If a spool runs out mid-print, mark it empty on the log and message \`@lab-host\` so it can be reordered.

## Tool return

### Shadow board
Calipers, hex keys, wire cutters, the multimeter, and the hot-air station each have a painted outline on the shadow board. Put every tool back on its outline before you leave the bench. If a tool is missing, post in the lab channel rather than taking one from another bench.

### End of session
Clear the build plate, sweep scraps and wire clippings into the bin, wipe the bench, and switch off the iron and fume extractor. Close the lab door and make sure the coffee pot is not left running.`,
      category: "equipment",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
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
      stewardContact: "@lab-host",
      rules: [
        "Safety glasses and fume extraction are mandatory at soldering benches.",
        "Never leave a powered soldering iron unattended; keep the tip under 400 °C.",
        "Book the 3D printer queue before slicing and cancel if you cannot make it.",
        "Log spool ID and estimated grams on the whiteboard, and return spools to the dry box.",
        "Overnight prints must run under six hours and start before 22:00.",
        "Return every tool to its outline on the shadow board when finished.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-quiet-coworking-call-booths",
      slug: "quiet-coworking-call-booths",
      title: "Quiet Coworking & Call Booths",
      summary:
        "Upstairs focus rules: deep-work hours, using the monitor desks, booking the two call booths, and desk etiquette.",
      markdownBody: `Quiet Coworking is the upstairs focus room. Treat it like a library: quiet conversation is welcome, but calls, meetings, and anything with sound belong in a call booth or the courtyard.

## The quiet floor

### Hours and expectations
The room is open from 07:00 to 22:00 for anyone with a Belfry sign-in. Use headphones for music, videos, and notifications, and switch notifications to silent when you sit down. Short, quiet questions are fine; anything longer than a minute or two should move to a booth or the hallway.

### Room layout
The window wall has the monitor desks and standing desks, the reading nook sits in the back corner, and the two call booths are beside the stairs. Whiteboards are available for quick sketches — wipe them clean before you leave.

## Deep-work hours

### Peak focus blocks
Weekday mornings (09:00–12:00) and afternoons (14:00–17:00) are deep-work hours. During these blocks, keep voices low, take all calls out of the room, and avoid holding stand-up meetings at desks. If you need to pair on a screen-heavy task, use the reading nook or a booth.

### Reading nook
The nook is reserved for silent reading and screen-free pairing. Please do not take calls, play audio, or hold group discussions there. Leave the cushions and blanket folded when you finish.

## Monitor desks

### Available desks
There are six hot desks, four of them fitted with a 27-inch monitor, keyboard, and USB-C dock. Desks are first-come, first-served; if you step away for more than 30 minutes, pack up your things so someone else can use the space. The docks support HDMI or USB-C and charge a laptop at up to 60 W.

### Desk etiquette
No food or uncovered drinks at monitor desks — use the kitchen bar for meals. Wipe the desk, coil or tuck your cables, and log out of shared browser profiles before leaving. Report a broken monitor, dock, or lamp to \`@hub-hosts\` and add a note to the whiteboard.

## Call booths

### Booking a booth
The two booths are bookable on the shared calendar; scan the QR code on each door to check availability or book. Sessions are capped at 45 minutes with a 5-minute buffer between bookings. If you finish early, release the rest of your slot so other members can use it.

### Inside the booth
Close the door fully, use headphones, and keep your voice at a normal conversational level. The booths are ventilated but not soundproof — avoid speakerphone. Switch off the light and fan, and leave the door open when you leave.

## Reporting issues

### Escalation
If someone is being disruptive, ping \`@hub-hosts\` instead of confronting them directly. For urgent building or safety issues, contact the host on duty. Lost and found items are held at the front desk for one week.`,
      category: "space",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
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
      stewardContact: "@hub-hosts",
      rules: [
        "Take calls and meetings in a call booth or the courtyard, never at a desk.",
        "Use headphones for all audio and keep phone notifications silent.",
        "Respect deep-work hours (weekday 09:00–12:00 and 14:00–17:00).",
        "Leave a hot desk after 30 minutes away so others can use it.",
        "Book call booths on the shared calendar and release unused time.",
        "No food or uncovered drinks at monitor desks.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-outdoor-courtyard-and-rooftop",
      slug: "outdoor-courtyard-and-rooftop",
      title: "Outdoor Courtyard & Rooftop",
      summary:
        "Evening hangouts, shared bikes and racks, running the BBQ grill safely, and neighbor quiet hours after 22:00.",
      markdownBody: `The Outdoor Courtyard is the garden space behind the Kitchen & Coffee Bar, with the rooftop reached through the east stairwell. It hosts evening hangouts and the Thursday sunset BBQ during the warmer months. The courtyard gate pin sits at latitude 48.2082, longitude 16.3738.

## Courtyard and rooftop access

### Hours
The courtyard is open to members from 07:00 to 22:00. The rooftop closes at 21:30 and may be closed at short notice for wind or rain. Both areas are closed during storms because of falling branches and loose furniture. Hosts may extend hours for a booked event.

### Weather rules
If it starts to rain, move into the Main Hall or the covered walkway by the front entrance. Bring cushions, paper, and any borrowed blankets inside. In high wind, fold the parasols and move the picnic tables closer to the building.

## Evening hangouts

### Regular nights
Thursday evenings are the sunset BBQ; Fridays alternate between board games and outdoor film nights — check the community calendar. Quiet conversation, drinks, and non-amplified music are welcome until 22:00. Keep the walkway to the kitchen clear for catering and accessibility.

### Furniture and dishes
Use the folding tables in the shed and return them to the same spot when you finish. Take all plates, cups, and rubbish inside to the kitchen — the courtyard bins are for dry recycling only. Put chairs back around the tables; do not leave them scattered across the lawn.

## Shared bikes and racks

### Using shared bikes
The two community bikes are labelled **Hub 1** and **Hub 2** and live in the covered east rack. Members may borrow them for errands during the day; take the lock key from the hook by the courtyard door and return it with the bike. Wear a helmet (two spares hang on the rack) and report a flat tyre or brake problem to \`@outdoor-steward\` immediately. Do not take the shared bikes overnight.

### Bike parking
Lock personal bikes only to the covered racks along the east wall. Cargo bikes and trailers use the two long racks by the gate. Never lock bikes to picnic tables, planters, or the gate itself, and bring bikes inside only for repairs in the Hardware Lab.

## Grill and BBQ cleanup

### Lighting the grill
Wheel the grill from under the tarp to the marked concrete pad away from the trees and the building. Open the gas valve slowly at the bottle, then press the igniter; if it does not light within a few seconds, turn the gas off, wait, and try again. Never walk away from a lit grill, and keep the fire extinguisher mounted by the courtyard door within arm's reach. Vegan and veggie options go on the upper rack with the labelled tongs.

### Cleanup checklist
Close the gas valve at the bottle first, then let the grill burn off and cool completely before covering it. Scrape the grates, empty the grease tray into the kitchen bin, wipe the side shelves, and wheel the grill back under the tarp. Confirm the gas bottle is closed and the extinguisher is back on its bracket.

## Neighbor quiet hours

### After 22:00
The courtyard borders residential gardens, so quiet hours run from 22:00 to 07:00. After 22:00 there is no amplified music or speaker use in the courtyard, and voices should stay low. Move evening conversations inside the Main Hall or to the Kitchen; close the courtyard gate gently and make sure the string lights are switched off.`,
      category: "activity-outside",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
      videoUrl: null,
      audioUrl: null,
      roomId: "outdoor-courtyard",
      locationMode: "outdoor",
      lat: 48.2082,
      lng: 16.3738,
      altitude: 171,
      heading: 0,
      pinX: -0.25,
      pinY: 0,
      pinZ: 10.2,
      requiredRole: "member",
      stewardContact: "@outdoor-steward",
      rules: [
        "Courtyard is open 07:00–22:00; rooftop closes at 21:30.",
        "Never leave a lit grill unattended; keep the extinguisher within reach.",
        "Close the gas bottle after cooking and let the grill cool before covering.",
        "Lock personal bikes only to the designated racks; return shared bikes and keys.",
        "Respect neighbor quiet hours after 22:00 — no amplified sound, keep voices low.",
        "Take dishes and rubbish inside and return furniture to where you found it.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-guest-access-and-house-rules",
      slug: "guest-access-and-house-rules",
      title: "Guest Access & House Rules",
      summary:
        "Belfry membership roles explained, bringing day guests, kitchen cleanup, and the closing checklist for the last person out.",
      markdownBody: `Hack the Hub runs on a simple trust model: everyone signs in with Belfry, and the role attached to your account decides what you can do. This page explains the roles, how to bring a guest for the day, and the shared house rules that keep the building welcoming and safe.

## Belfry membership roles

### Viewer
Anyone who signs in with a Belfry account is a \`viewer\` by default. Viewers can read every published wiki guide, browse the room directory, and use search. They cannot edit pages, book equipment, or bring guests.

### Member
Belfry members are \`member\` role. Members can create and edit wiki pages, book call booths and the 3D printers after an induction, use the coffee bar and shared bikes, and bring day guests. Some equipment and outdoor activities require a member sign-in before use.

### Host
Hosts are community stewards. They can manage rooms and pins, approve after-hours access and events, publish closing notices, and help with incidents. Hosts are listed as \`@hub-hosts\` in this wiki; specific spaces have their own stewards such as \`@lab-host\` and \`@av-steward\`.

## Bringing day guests

### Signing in guests
Each member may bring up to two day guests at a time. Sign them in at the front desk in the Main Hall, write their name and your name in the guest log, and hand them a visitor badge. Guests should stay with their host in shared rooms and must not enter the Hardware Lab without a host present.

### Guest responsibilities
Guests are welcome to use the Main Hall, Kitchen, Quiet Coworking, and Courtyard while accompanied. They may not operate the soldering stations, 3D printers, or BBQ grill without a member present, and they cannot use the Belfry door pass to enter alone. After-hours guests require host approval at least 24 hours in advance.

## Kitchen cleanup

### After eating
Wash, dry, and return every dish to the cupboard on the same visit — do not leave items in the drying rack overnight. Wipe the counter and table, clear crumbs from the sink, and put the sponge back on the riser. Take recycling to the bin by the courtyard door and compost to the green caddy.

### Shared fridge rules
Label anything you put in the fridge with your name and the date. Unlabelled or expired food is cleared every Friday at 17:00. Keep strong-smelling food sealed and use the lower shelf for large containers. Clean up spills immediately so the fridge stays pleasant for everyone.

## Closing checklist

### Last person out
If you are the last person in the building, run the closing checklist before leaving:
1. Check the Main Hall, Hardware Lab, Kitchen, Quiet Coworking, and Courtyard are empty and tidy.
2. Switch off soldering irons, fume extractors, and the espresso machine; confirm the grill gas is closed.
3. Close and latch all windows; shut the courtyard gate and lock the rooftop stair door.
4. Turn off lights and the projector, then arm the alarm and lock the street entrance.
5. Post a short closing note in the community chat tagging \`@hub-hosts\`.

### Handover notes
Log any damage, missing supply, or broken equipment in the steward log and tag the relevant steward. If something is unsafe, do not leave it for the next day — contact the host on duty.`,
      category: "rule",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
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
      stewardContact: "@hub-hosts",
      rules: [
        "Sign in with Belfry to enter; only members and hosts may bring day guests.",
        "Members must stay with their guests at all times and log them in at the front desk.",
        "Wash, dry, and put away dishes immediately after eating.",
        "Label fridge items with name and date; unlabelled food is cleared Fridays at 17:00.",
        "Complete the closing checklist if you are the last person out of the building.",
        "Report damage or safety issues to @hub-hosts the same day.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-main-hall-av-demo-stage",
      slug: "main-hall-av-demo-stage",
      title: "Main Hall & Demo Stage",
      summary:
        "Connect a laptop over HDMI or USB-C, run the wireless mics, host lightning talks, and reset the hall after an event.",
      markdownBody: `The Main Hall seats 60 people and hosts Thursday lightning talks, community demos, and workshops. The low stage at the north end has a lectern with laptop inputs and a small AV rack; the mixer and projector are controlled from the wall panel labelled **Screen**.

## The hall and stage

### Capacity and layout
The default layout is six rows of ten chairs facing the stage, with an accessible aisle down the left side and space for wheelchairs at the front right. The demo tables fold away into the storage alcove behind the stage. Keep the emergency exits clear at all times.

### Booking the stage
Reserve the hall on the shared calendar at least 24 hours before a talk or workshop, and tell \`@av-steward\` if you need extra mics or a rehearsal slot. Community lightning talks take priority on Thursday evenings; workshops should be scheduled on weekday mornings or afternoons.

## Projector and display

### HDMI connection
The lectern has a tethered HDMI cable on input 2; an external HDMI cable for a guest laptop runs to the wall plate on input 3. Select the input on the **Screen** wall panel. If the picture does not appear, press the source button once to rescan, then check the laptop's display mirroring setting.

### USB-C connection
A USB-C cable is also tethered to the lectern and supports video plus 60 W laptop charging. Use the same **Screen** panel to choose the USB-C input. Some laptops need a minute to negotiate the display; if it stays blank, unplug and replug the cable firmly.

### Powering down
Switch the projector off using the **Screen** wall panel so the fan can finish its cool-down cycle. Never cut power at the wall or unplug the projector mid-cycle. Leave the remote in its cradle on the lectern.

## Wireless microphones

### Handheld mics
Two handheld wireless microphones live in the charging dock beside the AV rack and are labelled 1 and 2 on the mixer. Check the battery indicator before a session and swap the mic into the dock when you are done. Keep the antennas upright and unobstructed.

### Lavalier and gain
One clip-on lavalier mic is kept in the dock's third slot for presenters who prefer hands-free. Set the mixer gain so speech peaks below the yellow zone; if feedback starts, lower the gain slightly and move away from the speakers. Mute the mic when not in use and return it to its slot at the end.

## Lightning talks

### Format and timing
Thursday lightning talks start at 18:30 and run five minutes per speaker with a one-minute changeover. The countdown timer sits on the lectern — give speakers a one-minute warning card and stop at five. Sign up on the talk sheet pinned beside the hall door or message \`@av-steward\`.

### Running a slot
As host, introduce each speaker by name and topic, keep an eye on the time, and take one or two questions if the schedule allows. Ask speakers to join the front row after their talk. Keep an eye on the back exit and remind attendees to move conversations to the Kitchen afterwards.

## Resetting the space

### Chairs and tables
After an event, return chairs to the posted six-row layout (the diagram is on the wall by the light switch). Fold any demo tables and slide them back into the storage alcove. Check under seats for bottles, cables, and lost property.

### Clean and ready
Wipe the lectern, coil cables and hang them on the blue hook behind the curtain, clear the whiteboard, and return the mixer to its home settings. Switch off the projector via the wall panel, turn off the stage lights, and confirm the mics are docked. Walk the hall once more before locking up.`,
      category: "space",
      status: "published",
      entryType: "wiki",
      parentSlug: null,
      relatedSlugs: [],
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
      stewardContact: "@av-steward",
      rules: [
        "Book the stage at least 24 hours ahead and tell @av-steward about extra AV needs.",
        "Use the Screen wall panel to switch inputs and power the projector down.",
        "Keep mic gain below the yellow zone and return mics to the charging dock.",
        "Thursday lightning talks are five minutes per speaker with a one-minute changeover.",
        "Reset chairs to the posted six-row layout and coil cables on the blue hook.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function seedExampleEntries(now: string): WikiPage[] {
  return [
    {
      id: "page-dialing-in-light-roast-espresso-beans",
      slug: "dialing-in-light-roast-espresso-beans",
      title: "Dialing in the new Ethiopian light roast beans",
      summary:
        "Quick grind-setting notes and extraction timing for the batch currently in the hopper.",
      markdownBody: `The new Ethiopian light roast batch is now in the hopper. Light roasts are denser and a little harder to extract, so expect to grind noticeably finer and pull slightly longer than the previous house blend. This thread collects the settings the baristas have landed on so far — add a reply if you find a better recipe.

## Starting recipe

### Dose and yield
Start at 18 g in and aim for 36–38 g out. Light roasts tolerate a touch more water, so do not be afraid to let the shot run a few seconds longer.

### Grind setting
Begin about two clicks finer than the green tape line on the collar and adjust from there. The grinder collar is currently marked "Ethiopia — 2 clicks finer" on the whiteboard.

## Reading the shot

### Fast and sour
If the shot runs under 25 seconds and tastes sharp or grassy, grind finer in small steps. Light roasts can channel easily — give the puck a quick WDT stir before tamping.

### Slow and bitter
If it chokes past 38 seconds and tastes dry, back off a click. Check that the beans have rested at least five days after roast; very fresh beans degas and pull erratically.

## Notes for the next person

### Keep the log updated
Write any successful setting on the whiteboard beside the grinder and mention the roast date. When the bag gets low, ping \`@barista-steward\` so a fresh batch is ordered before the weekend.

### Milk drinks
For flat whites, these beans stay bright through oat milk at 60–65 °C. Keep the milk slightly less sweet than usual — stopping a degree earlier helps the berry notes come through.`,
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
      stewardContact: "@barista-steward",
      rules: [
        "Adjust the grinder only while dialling in the new beans and mark the setting on the whiteboard.",
        "Leave the bar clean and ready for the next person after each session.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
      authorPubkey: "hub-seed-stewards",
      authorName: "Hack the Hub Stewards",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "page-hack-the-hub-week-one-recap",
      slug: "hack-the-hub-week-one-recap",
      title: "Hack the Hub: Week One Recap & New Builds",
      summary:
        "Highlights from the first demo night, hardware lab projects, and upcoming courtyard sessions.",
      markdownBody: `Week one at Hack the Hub wrapped up with a packed Main Hall for our first demo night. Here is a quick recap of what people built and what is coming up next.

## Demo night highlights

### Hardware Lab builds
Three teams showed off their first builds: a solar-powered weather station, a custom mechanical keyboard with hot-swap sockets, and a motion-activated courtyard lamp. The weather station logs readings to the shared dashboard and is mounted near the rooftop stairwell.

### Kitchen experiments
The coffee bar crew dialled in the new Ethiopian light roast and served pour-overs during the break. Notes for the current batch live in the espresso thread on the wiki.

## Upcoming sessions

### Courtyard evenings
Thursday sunset BBQs continue through the month, weather permitting. Bring a dish to share and remember neighbor quiet hours start at 22:00.

### Workshops to watch for
The Hardware Lab is planning a soldering 101 refresher and a 3D-printing finishing workshop. Dates will be posted on the community calendar and in the Main Hall.

## How to get involved

### Join a build
Anyone with a Belfry sign-in can start a thread on a room page or add a guide to the wiki. Share your project notes, photos, or a short walk-and-talk clip so others can learn from it.

### Keep the hub tidy
Reset the stage chairs after events, wipe the coffee bar, and log anything broken with \`@hub-hosts\`.`,
      category: "guide",
      status: "published",
      entryType: "blog",
      parentSlug: null,
      relatedSlugs: ["welcome-to-the-hub", "main-hall-av-demo-stage"],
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
      pinZ: -3.2,
      requiredRole: "viewer",
      stewardContact: "@hub-hosts",
      rules: [
        "Reset the Main Hall chairs and tables after community events.",
        "Report damaged equipment or missing tools to @hub-hosts the same day.",
      ],
      media: [],
      highlights: [],
      videoHighlights: [],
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
      entry_type TEXT NOT NULL DEFAULT 'wiki',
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

  // Idempotently seed the example blog/thread entries even on existing databases.
  const now = new Date().toISOString();
  const examplePages = seedExampleEntries(now);
  const seedExtras = db.transaction((items: WikiPage[]) => {
    for (const page of items) {
      const existing = db
        .prepare("SELECT id FROM wiki_pages WHERE slug = ?")
        .get(page.slug) as { id: string } | undefined;
      if (existing) continue;
      insertPageRow(db, page);
      insertRevisionRow(db, page, 1, page.authorPubkey, page.authorName, page.createdAt);
    }
  });
  seedExtras(examplePages);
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
  if (filters.entryType) {
    where.push("entry_type = ?");
    params.push(filters.entryType);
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
    .prepare(`SELECT * FROM wiki_pages ${clause} ORDER BY updated_at DESC, title ASC`)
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

/** Lists threads attached to a parent slug in chronological order. */
export function listThreadsByParentSlug(parentSlug: string): WikiPage[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM wiki_pages
       WHERE parent_slug = ?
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
