import { randomUUID } from "node:crypto";

import { getDb, getRoom } from "./db";
import {
  deleteTableRowFromPg,
  isPostgresEnabled,
  syncTableRowById,
} from "./pg";

export type InventoryStatus = "available" | "in_use" | "maintenance";

export const INVENTORY_STATUSES: readonly InventoryStatus[] = [
  "available",
  "in_use",
  "maintenance",
] as const;

export function isInventoryStatus(value: unknown): value is InventoryStatus {
  return (
    typeof value === "string" && (INVENTORY_STATUSES as readonly string[]).includes(value)
  );
}

export interface InventoryCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryItem {
  id: string;
  categoryId: string;
  roomId: string | null;
  name: string;
  icon: string;
  imageUrl: string | null;
  shelfLabel: string;
  slotOrder: number;
  quantity: number;
  status: InventoryStatus;
  accessRole: string;
  prerequisites: string;
  setupNotes: string;
  linkedPostSlug: string | null;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryCategoryInput {
  id?: string;
  slug?: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  sortOrder?: number;
}

export interface InventoryCategoryPatch {
  slug?: string;
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  sortOrder?: number;
}

export interface InventoryItemInput {
  id?: string;
  categoryId: string;
  roomId?: string | null;
  name: string;
  icon?: string;
  imageUrl?: string | null;
  shelfLabel?: string;
  slotOrder?: number;
  quantity?: number;
  status?: InventoryStatus;
  accessRole?: string;
  prerequisites?: string;
  setupNotes?: string;
  linkedPostSlug?: string | null;
  description?: string;
}

export interface InventoryItemPatch {
  categoryId?: string;
  roomId?: string | null;
  name?: string;
  icon?: string;
  imageUrl?: string | null;
  shelfLabel?: string;
  slotOrder?: number;
  quantity?: number;
  status?: InventoryStatus;
  accessRole?: string;
  prerequisites?: string;
  setupNotes?: string;
  linkedPostSlug?: string | null;
  description?: string;
}

export interface InventoryListResult {
  categories: InventoryCategory[];
  items: InventoryItem[];
}

type Db = ReturnType<typeof getDb>;

type InventoryCategoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

type InventoryItemRow = {
  id: string;
  category_id: string;
  room_id: string | null;
  name: string;
  icon: string;
  image_url: string | null;
  shelf_label: string;
  slot_order: number;
  quantity: number;
  status: string;
  access_role: string;
  prerequisites: string;
  setup_notes: string;
  linked_post_slug: string | null;
  description: string;
  created_at: string;
  updated_at: string;
};

const ensuredDatabases = new WeakSet<object>();

function nowIso(): string {
  return new Date().toISOString();
}

function mapCategory(row: InventoryCategoryRow): InventoryCategory {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description ?? "",
    icon: row.icon || "box",
    color: row.color || "#d97706",
    sortOrder: row.sort_order ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapItem(row: InventoryItemRow): InventoryItem {
  return {
    id: row.id,
    categoryId: row.category_id,
    roomId: row.room_id ?? null,
    name: row.name,
    icon: row.icon || "package",
    imageUrl: row.image_url ?? null,
    shelfLabel: row.shelf_label ?? "",
    slotOrder: row.slot_order ?? 0,
    quantity: row.quantity ?? 0,
    status: isInventoryStatus(row.status) ? row.status : "available",
    accessRole: row.access_role ?? "",
    prerequisites: row.prerequisites ?? "",
    setupNotes: row.setup_notes ?? "",
    linkedPostSlug: row.linked_post_slug ?? null,
    description: row.description ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "item";
}

function uniqueCategorySlug(db: Db, base: string, excludeId?: string): string {
  const cleaned = slugify(base);
  let candidate = cleaned;
  let suffix = 2;
  for (;;) {
    const row = db
      .prepare("SELECT id FROM inventory_categories WHERE slug = ?")
      .get(candidate) as { id: string } | undefined;
    if (!row || row.id === excludeId) return candidate;
    candidate = `${cleaned}-${suffix}`;
    suffix += 1;
  }
}

/* --------------------------------------------------------------------------
   Seed data — Valley of the Commons inventory across the five hub categories
   -------------------------------------------------------------------------- */

type SeedItem = Omit<InventoryItem, "categoryId" | "createdAt" | "updatedAt">;

interface SeedCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sortOrder: number;
  items: SeedItem[];
}

/** Seeded item name -> illustrated PNG path in public/images/inventory/. */
export const INVENTORY_ITEM_IMAGE_URLS: Record<string, string> = {
  "Hakko Soldering Station": "/images/inventory/soldering-station.png",
  "Prusa MK4 3D Printer": "/images/inventory/3d-printer.png",
  "Digital Oscilloscope": "/images/inventory/oscilloscope.png",
  "Cordless Drill Kit": "/images/inventory/cordless-drill.png",
  "Precision Screwdriver Set": "/images/inventory/screwdriver-set.png",
  "Bench Power Supply": "/images/inventory/bench-power-supply.png",
  "Acoustic Guitar": "/images/inventory/acoustic-guitar.png",
  "61-Key MIDI Keyboard": "/images/inventory/midi-keyboard.png",
  "Cajón Drum": "/images/inventory/cajon-drum.png",
  "Studio Condenser Mic": "/images/inventory/studio-condenser-mic.png",
  "Audio Interface 2i2": "/images/inventory/audio-interface.png",
  "Dual-Boiler Espresso Machine": "/images/inventory/espresso-machine.png",
  "Burr Coffee Grinder": "/images/inventory/coffee-grinder.png",
  "Milk Frothing Pitchers": "/images/inventory/milk-pitchers.png",
  "Induction Cooktop": "/images/inventory/induction-cooktop.png",
  "Chef Knife Roll": "/images/inventory/chef-knife-roll.png",
  "4K Projector": "/images/inventory/4k-projector.png",
  "Wireless Lapel Mic Kit": "/images/inventory/wireless-lapel-mic.png",
  "Tripod & Ring Light": "/images/inventory/tripod-ring-light.png",
  "Bluetooth PA Speaker": "/images/inventory/pa-speaker.png",
  "HDMI Capture Card": "/images/inventory/hdmi-capture-card.png",
  "Trekking Poles Pair": "/images/inventory/trekking-poles.png",
  "Headlamps Pack": "/images/inventory/headlamps.png",
  "First-Aid Trail Kit": "/images/inventory/first-aid-kit.png",
  "Portable Hammocks": "/images/inventory/hammock.png",
  "Bike Repair Stand": "/images/inventory/bike-repair-stand.png",
};

function buildSeedCategories(): SeedCategory[] {
  const item = (seed: Omit<SeedItem, "imageUrl" | "icon" | "accessRole" | "prerequisites" | "setupNotes" | "linkedPostSlug" | "description"> & Partial<SeedItem>): SeedItem => ({
    icon: "package",
    imageUrl: INVENTORY_ITEM_IMAGE_URLS[seed.name] ?? null,
    accessRole: "Open to all",
    prerequisites: "",
    setupNotes: "",
    linkedPostSlug: null,
    description: "",
    ...seed,
  });

  return [
    {
      id: "inv-cat-hardware-tools",
      slug: "hardware-tools",
      name: "Hardware & Tools",
      description:
        "Soldering stations, 3D printing, test gear, and hand tools in the Convivial Tech & Hardware Workshop for prototyping, repair, and open hardware projects.",
      icon: "wrench",
      color: "#f59e0b",
      sortOrder: 0,
      items: [
        item({
          id: "inv-item-hakko-soldering-station",
          roomId: "hardware-lab",
          name: "Hakko Soldering Station",
          icon: "flame",
          shelfLabel: "Workbench · Top Shelf",
          slotOrder: 0,
          quantity: 2,
          status: "available",
          accessRole: "Steward intro (@workshop-stewards)",
          prerequisites:
            "Safety glasses on and fume extractor running before the iron heats up; complete the workshop safety orientation.",
          setupNotes:
            "Set 350 °C for leaded solder or 370 °C for lead-free; never exceed 400 °C. Tin the tip before and after use, return the iron to its stand, and switch off after the session.",
          linkedPostSlug: "workshops-hardware-and-tools",
          description:
            "Digital temperature-controlled soldering station with fine conical and medium chisel tips for electronics and wire work.",
        }),
        item({
          id: "inv-item-prusa-mk4-3d-printer",
          roomId: "hardware-lab",
          name: "Prusa MK4 3D Printer",
          icon: "printer",
          shelfLabel: "Electronics Shelf",
          slotOrder: 1,
          quantity: 1,
          status: "in_use",
          accessRole: "Steward intro (@workshop-stewards)",
          prerequisites:
            "Book the printer on the shared calendar and slice with the shared profile before starting.",
          setupNotes:
            "Remove purge lines from the build plate, return open filament spools to the sealed box, and check in person for the first layer on overnight prints.",
          linkedPostSlug: "workshops-hardware-and-tools",
          description:
            "Open-frame FDM 3D printer for prototyping brackets, enclosures, and workshop jigs in PLA and PETG.",
        }),
        item({
          id: "inv-item-digital-oscilloscope",
          roomId: "hardware-lab",
          name: "Digital Oscilloscope",
          icon: "activity",
          shelfLabel: "Electronics Shelf",
          slotOrder: 2,
          quantity: 1,
          status: "maintenance",
          accessRole: "Steward intro (@workshop-stewards)",
          prerequisites:
            "Workshop orientation plus a quick walkthrough with @workshop-stewards.",
          setupNotes:
            "Tagged out for a cracked probe clip and calibration check — do not remove the maintenance tag until @workshop-stewards clears it.",
          linkedPostSlug: "workshops-hardware-and-tools",
          description:
            "Two-channel 100 MHz bench oscilloscope with probes for debugging circuits and checking signals.",
        }),
        item({
          id: "inv-item-cordless-drill-kit",
          roomId: "hardware-lab",
          name: "Cordless Drill Kit",
          icon: "drill",
          shelfLabel: "Wall Rack A",
          slotOrder: 3,
          quantity: 1,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "No formal orientation; wear eye protection and check the bit is seated before use.",
          setupNotes:
            "Return both batteries to the charger on Wall Rack A after use and put the bit set back in the case.",
          linkedPostSlug: "workshops-hardware-and-tools",
          description:
            "18V cordless drill with two batteries, charger, and a wood and masonry bit set in a labelled case.",
        }),
        item({
          id: "inv-item-precision-screwdriver-set",
          roomId: "hardware-lab",
          name: "Precision Screwdriver Set",
          icon: "screwdriver",
          shelfLabel: "Workbench · Top Shelf",
          slotOrder: 4,
          quantity: 3,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "None — use on the workbench mat and count every bit back into the tray.",
          setupNotes:
            "Retract bits into the tray and return the case to its marked outline on the top shelf.",
          linkedPostSlug: "workshops-hardware-and-tools",
          description:
            "Magnetic bit-driver sets with Torx, hex, and Phillips bits for electronics repair and small hardware.",
        }),
        item({
          id: "inv-item-bench-power-supply",
          roomId: "hardware-lab",
          name: "Bench Power Supply",
          icon: "plug-zap",
          shelfLabel: "Wall Rack A",
          slotOrder: 5,
          quantity: 1,
          status: "available",
          accessRole: "Steward intro (@workshop-stewards)",
          prerequisites:
            "Workshop orientation and confirmation you can set current limits before connecting a circuit.",
          setupNotes:
            "Set voltage and current limit before clipping leads on; switch off and unplug after use, and never leave it powering a project unattended.",
          linkedPostSlug: "workshops-hardware-and-tools",
          description:
            "Adjustable 0–30 V / 0–5 A single-channel bench power supply with current limiting and banana-plug leads.",
        }),
      ],
    },
    {
      id: "inv-cat-music-instruments",
      slug: "music-instruments",
      name: "Music Instruments",
      description:
        "Shared instruments for evening jams, songwriting, and recording sessions around the Main Hall and studio corner.",
      icon: "music",
      color: "#8b5cf6",
      sortOrder: 1,
      items: [
        item({
          id: "inv-item-acoustic-guitar",
          roomId: "main-hall",
          name: "Acoustic Guitar",
          icon: "guitar",
          shelfLabel: "Main Hall · Instrument Rack",
          slotOrder: 0,
          quantity: 2,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Sign in with Belfry and log the guitar out on the rack clipboard before taking it from the hall.",
          setupNotes:
            "Wipe the strings after playing, slacken nothing, and return the guitar to the same hook on the instrument rack with the clip-on tuner.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Full-size steel-string acoustic guitar with gig bag and clip-on tuner, tuned to standard.",
        }),
        item({
          id: "inv-item-midi-keyboard",
          roomId: "main-hall",
          name: "61-Key MIDI Keyboard",
          icon: "piano",
          shelfLabel: "Main Hall · Instrument Rack",
          slotOrder: 1,
          quantity: 1,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "No experience needed; use headphones for late-night practice so quiet hours are respected.",
          setupNotes:
            "Plug into USB-C or the 5-pin MIDI port, wrap the cable on the marked hook, and return the sustain pedal to the rack pouch.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "USB-C bus-powered 61-key MIDI controller keyboard with sustain pedal for sessions and recording.",
        }),
        item({
          id: "inv-item-cajon-drum",
          roomId: "main-hall",
          name: "Cajón Drum",
          icon: "drum",
          shelfLabel: "Main Hall · Instrument Rack",
          slotOrder: 2,
          quantity: 1,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "None — play it on the rug by the instrument rack and keep volume reasonable during quiet hours.",
          setupNotes:
            "Brush off dust, tighten nothing, and store the cajón upright behind the rack strap with the brushes in its side pocket.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Birch plywood cajón with internal snares and a pair of brushes for acoustic jam sessions.",
        }),
        item({
          id: "inv-item-studio-condenser-mic",
          roomId: "main-hall",
          name: "Studio Condenser Mic",
          icon: "mic",
          shelfLabel: "Studio Corner Shelf",
          slotOrder: 3,
          quantity: 1,
          status: "available",
          accessRole: "Host approval (@av-stewards)",
          prerequisites:
            "Studio corner booking confirmed by @av-stewards; use with a pop filter and keep gains conservative.",
          setupNotes:
            "Handle by the body only, mount on the boom arm with the shock mount, and return to the foam-lined shelf box after recording.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Large-diaphragm cardioid condenser microphone for vocals and acoustic recording in the studio corner.",
        }),
        item({
          id: "inv-item-audio-interface-2i2",
          roomId: "main-hall",
          name: "Audio Interface 2i2",
          icon: "sliders-horizontal",
          shelfLabel: "Studio Corner Shelf",
          slotOrder: 4,
          quantity: 1,
          status: "available",
          accessRole: "Host approval (@av-stewards)",
          prerequisites:
            "Studio corner booking plus a quick check that your laptop has the driver-free USB class driver enabled.",
          setupNotes:
            "Set phantom power to +48V only for condenser mics, disconnect USB before moving, and coil the XLR cables on the shelf hooks.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Two-in/two-out USB audio interface with two combo XLR/TRS inputs and phantom power for recording and streaming.",
        }),
      ],
    },
    {
      id: "inv-cat-kitchen-coffee",
      slug: "kitchen-coffee",
      name: "Kitchen & Coffee",
      description:
        "Espresso bar gear, shared kitchen tools, and cookware for community meals in the Community Kitchen & Coffee Bar.",
      icon: "coffee",
      color: "#10b981",
      sortOrder: 2,
      items: [
        item({
          id: "inv-item-espresso-machine",
          roomId: "kitchen-coffee",
          name: "Dual-Boiler Espresso Machine",
          icon: "coffee",
          shelfLabel: "Coffee Bar · Counter",
          slotOrder: 0,
          quantity: 1,
          status: "available",
          accessRole: "Barista intro (@kitchen-stewards)",
          prerequisites:
            "Complete the 10-minute barista intro with @kitchen-stewards and read the Community Kitchen & Coffee Bar guide.",
          setupNotes:
            "Fill the water reservoir, wait 10–15 minutes for heat and pressure to stabilise, purge the group head, and wipe the steam wand after every use. Run the end-of-day water backflush.",
          linkedPostSlug: "espresso-machine-coffee-bar",
          description:
            "Stainless dual-boiler espresso machine with PID control, E61-style group head, and steam wand on the coffee bar counter.",
        }),
        item({
          id: "inv-item-burr-coffee-grinder",
          roomId: "kitchen-coffee",
          name: "Burr Coffee Grinder",
          icon: "bean",
          shelfLabel: "Coffee Bar · Counter",
          slotOrder: 1,
          quantity: 1,
          status: "available",
          accessRole: "Barista intro (@kitchen-stewards)",
          prerequisites:
            "Barista intro with @kitchen-stewards; change only one grind variable at a time and log recipes on the whiteboard.",
          setupNotes:
            "Start near the marked grind setting for the current beans, adjust in small steps, and brush out the chute weekly. Keep the hopper lid on.",
          linkedPostSlug: "espresso-machine-coffee-bar",
          description:
            "On-demand conical burr grinder for espresso and filter coffee, paired with the espresso machine.",
        }),
        item({
          id: "inv-item-milk-frothing-pitchers",
          roomId: "kitchen-coffee",
          name: "Milk Frothing Pitchers",
          icon: "milk",
          shelfLabel: "Coffee Bar · Counter",
          slotOrder: 2,
          quantity: 3,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Use a cold pitcher, fill about one-third full, and keep the steam tip just under the surface.",
          setupNotes:
            "Rinse and dry the pitcher immediately after steaming and return it upside-down to the rack on the counter.",
          linkedPostSlug: "espresso-machine-coffee-bar",
          description:
            "Stainless-steel milk frothing pitchers in 350 ml and 600 ml sizes for steaming and latte art.",
        }),
        item({
          id: "inv-item-induction-cooktop",
          roomId: "kitchen-coffee",
          name: "Induction Cooktop",
          icon: "flame",
          shelfLabel: "Kitchen · Prep Wall",
          slotOrder: 3,
          quantity: 1,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Use induction-compatible cookware only and keep the surface clear before powering on.",
          setupNotes:
            "Let the cooktop fan cool before switching off at the wall, and wipe the glass surface with a damp cloth once cool. Store the cord coiled on the prep wall hook.",
          linkedPostSlug: "espresso-machine-coffee-bar",
          description:
            "Portable double induction cooktop for community meal prep and workshop lunches.",
        }),
        item({
          id: "inv-item-chef-knife-roll",
          roomId: "kitchen-coffee",
          name: "Chef Knife Roll",
          icon: "utensils",
          shelfLabel: "Kitchen · Prep Wall",
          slotOrder: 4,
          quantity: 1,
          status: "available",
          accessRole: "Steward intro (@kitchen-stewards)",
          prerequisites:
            "Quick handling briefing with @kitchen-stewards; use the colour-coded cutting boards and never leave blades soaking in the sink.",
          setupNotes:
            "Wipe and dry each blade immediately, return knives to their slots in the roll, and roll it closed before hanging on the prep wall hook.",
          linkedPostSlug: "espresso-machine-coffee-bar",
          description:
            "Waxed-canvas knife roll with chef's knife, paring knife, bread knife, and honing steel.",
        }),
      ],
    },
    {
      id: "inv-cat-audio-av-gear",
      slug: "audio-av-gear",
      name: "Audio & AV Gear",
      description:
        "Projector, microphones, speakers, and lighting kit for weekly gatherings, talks, and recordings in the Main Hall.",
      icon: "speaker",
      color: "#3b82f6",
      sortOrder: 3,
      items: [
        item({
          id: "inv-item-4k-projector",
          roomId: "main-hall",
          name: "4K Projector",
          icon: "projector",
          shelfLabel: "AV Cabinet · Shelf A",
          slotOrder: 0,
          quantity: 1,
          status: "available",
          accessRole: "Host approval (@av-stewards)",
          prerequisites:
            "Event booking in the Main Hall and a handover from @av-stewards or a trained host.",
          setupNotes:
            "Connect via the lectern HDMI/USB-C wall panel, select the matching input, and power down with the Screen wall panel so the fan cools before unplugging. Coil the remote in the cabinet pouch.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "4K laser projector mounted above the Main Hall with HDMI over Cat6 to the lectern wall panel.",
        }),
        item({
          id: "inv-item-wireless-lapel-mic-kit",
          roomId: "main-hall",
          name: "Wireless Lapel Mic Kit",
          icon: "mic",
          shelfLabel: "AV Cabinet · Shelf A",
          slotOrder: 1,
          quantity: 2,
          status: "available",
          accessRole: "Host approval (@av-stewards)",
          prerequisites:
            "Main Hall booking; check battery levels and keep mic gain below feedback level.",
          setupNotes:
            "Clip the transmitter to the speaker's collar, pair it with the receiver, and return both mics to the charging dock by the AV rack when finished.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Two-channel wireless lavalier microphone kit with clip-on transmitters, receiver, and charging dock.",
        }),
        item({
          id: "inv-item-tripod-ring-light",
          roomId: "main-hall",
          name: "Tripod & Ring Light",
          icon: "sun",
          shelfLabel: "AV Cabinet · Shelf A",
          slotOrder: 2,
          quantity: 2,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Reserve for taping talks or photo sessions; extend tripod legs on a stable floor away from aisles.",
          setupNotes:
            "Collapse the tripod fully, store the ring light in its padded bag, and return the kit to Shelf A with the power adapter.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Portable light stand with dimmable LED ring light and phone/camera mount for recording sessions and talks.",
        }),
        item({
          id: "inv-item-bluetooth-pa-speaker",
          roomId: "main-hall",
          name: "Bluetooth PA Speaker",
          icon: "speaker",
          shelfLabel: "AV Cabinet · Shelf B",
          slotOrder: 3,
          quantity: 1,
          status: "in_use",
          accessRole: "Host approval (@av-stewards)",
          prerequisites:
            "Check with @av-stewards before taking it out of the cabinet; outdoor use must finish before neighbour quiet hours begin.",
          setupNotes:
            "Charge to full on the cabinet dock before use, keep volume respectful, and return the power cable and 3.5 mm aux lead in the side pocket.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "Battery-powered portable PA speaker with Bluetooth and mic input for workshops and courtyard gatherings.",
        }),
        item({
          id: "inv-item-hdmi-capture-card",
          roomId: "main-hall",
          name: "HDMI Capture Card",
          icon: "video",
          shelfLabel: "AV Cabinet · Shelf B",
          slotOrder: 4,
          quantity: 1,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Host approval if used during a live event; bring your own USB-C cable or borrow the labelled one.",
          setupNotes:
            "Plug the source into HDMI IN and the host laptop into USB-C, then return the card and labelled cable to the clear bin on Shelf B.",
          linkedPostSlug: "main-hall-and-gatherings",
          description:
            "USB-C 4K HDMI capture card for streaming talks and recording demos to a laptop.",
        }),
      ],
    },
    {
      id: "inv-cat-outdoor-trails",
      slug: "outdoor-trails",
      name: "Outdoor & Trails",
      description:
        "Trail, safety, and workshop gear for the alpine valley, kept between the Mudroom gear wall and the Courtyard bike shed.",
      icon: "mountain",
      color: "#22c55e",
      sortOrder: 4,
      items: [
        item({
          id: "inv-item-trekking-poles-pair",
          roomId: "outdoor-courtyard",
          name: "Trekking Poles Pair",
          icon: "footprints",
          shelfLabel: "Mudroom · Gear Wall",
          slotOrder: 0,
          quantity: 4,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "No orientation required; adjust the flick-locks so poles are the right height before heading out and tell someone your route.",
          setupNotes:
            "Wipe mud off the tips, collapse the poles, and clip each pair back into its numbered slot on the gear wall.",
          linkedPostSlug: "alpine-trails-rivers-and-outdoor-life",
          description:
            "Collapsible aluminium trekking poles with cork grips and rubber tips for rocky alpine trails.",
        }),
        item({
          id: "inv-item-headlamps-pack",
          roomId: "outdoor-courtyard",
          name: "Headlamps Pack",
          icon: "flashlight",
          shelfLabel: "Mudroom · Gear Wall",
          slotOrder: 1,
          quantity: 6,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Check the battery indicator before an evening hike and carry a spare set from the gear-wall bin.",
          setupNotes:
            "Switch off and store on red mode or locked, wipe the strap dry, and hang the headlamp back on its numbered hook.",
          linkedPostSlug: "alpine-trails-rivers-and-outdoor-life",
          description:
            "Rechargeable 300-lumen headlamps with red night mode and elastic straps, one per gear-wall hook.",
        }),
        item({
          id: "inv-item-first-aid-trail-kit",
          roomId: "outdoor-courtyard",
          name: "First-Aid Trail Kit",
          icon: "briefcase-medical",
          shelfLabel: "Mudroom · Gear Wall",
          slotOrder: 2,
          quantity: 2,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Sign out the kit on the mudroom clipboard before a trail day and check the seal is intact.",
          setupNotes:
            "Report anything used so @outdoor-stewards can restock it; return the kit to its labelled shelf box in the Mudroom.",
          linkedPostSlug: "alpine-trails-rivers-and-outdoor-life",
          description:
            "Compact waterproof first-aid kit with blister plasters, bandages, antiseptic, and emergency blanket.",
        }),
        item({
          id: "inv-item-portable-hammocks",
          roomId: "outdoor-courtyard",
          name: "Portable Hammocks",
          icon: "tent",
          shelfLabel: "Mudroom · Gear Wall",
          slotOrder: 3,
          quantity: 3,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Use only on the courtyard posts or trees with tree straps — never screw into trunks or structures.",
          setupNotes:
            "Dry the hammock if it got damp, check the straps for fraying, and stuff it back into its compression bag on the gear wall.",
          linkedPostSlug: "alpine-trails-rivers-and-outdoor-life",
          description:
            "Two-person gathered-end hammocks with tree straps and carabiners for courtyard and forest afternoons.",
        }),
        item({
          id: "inv-item-bike-repair-stand",
          roomId: "outdoor-courtyard",
          name: "Bike Repair Stand",
          icon: "bike",
          shelfLabel: "Courtyard · Bike Shed",
          slotOrder: 4,
          quantity: 1,
          status: "available",
          accessRole: "Open to all",
          prerequisites:
            "Use in the bike shed or courtyard, and ask @outdoor-stewards if you need a workshop tool that isn't attached to the stand.",
          setupNotes:
            "Clamp by the seatpost only, wipe grease from the clamp and tray, fold the legs, and chain it to the shed rail after use.",
          linkedPostSlug: "alpine-trails-rivers-and-outdoor-life",
          description:
            "Portable adjustable bike repair stand with tool tray for chain, brake, and tyre fixes at the courtyard bike shed.",
        }),
      ],
    },
  ];
}

function seedInventory(db: Db): void {
  const now = nowIso();
  const seedCategories = buildSeedCategories();

  const insertCategory = db.prepare(
    `INSERT INTO inventory_categories
      (id, slug, name, description, icon, color, sort_order, created_at, updated_at)
     VALUES (@id, @slug, @name, @description, @icon, @color, @sortOrder, @createdAt, @updatedAt)`,
  );
  const insertItem = db.prepare(
    `INSERT INTO inventory_items (
      id, category_id, room_id, name, icon, image_url, shelf_label, slot_order,
      quantity, status, access_role, prerequisites, setup_notes, linked_post_slug,
      description, created_at, updated_at
    ) VALUES (
      @id, @categoryId, @roomId, @name, @icon, @imageUrl, @shelfLabel, @slotOrder,
      @quantity, @status, @accessRole, @prerequisites, @setupNotes, @linkedPostSlug,
      @description, @createdAt, @updatedAt
    )`,
  );

  const seed = db.transaction(() => {
    for (const category of seedCategories) {
      insertCategory.run({
        id: category.id,
        slug: category.slug,
        name: category.name,
        description: category.description,
        icon: category.icon,
        color: category.color,
        sortOrder: category.sortOrder,
        createdAt: now,
        updatedAt: now,
      });
      for (const entry of category.items) {
        insertItem.run({
          ...entry,
          categoryId: category.id,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  });
  seed();
}

/**
 * Ensures inventory_items.image_url exists and backfills seeded item artwork for
 * rows that don't have an image yet. Custom image URLs are never overwritten.
 */
export function migrateInventoryImages(db: Db): void {
  const columns = db.prepare("PRAGMA table_info(inventory_items)").all() as {
    name: string;
  }[];
  if (!columns.some((column) => column.name === "image_url")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN image_url TEXT");
  }

  const update = db.prepare(
    `UPDATE inventory_items
        SET image_url = ?
      WHERE name = ?
        AND (image_url IS NULL OR trim(image_url) = '')`,
  );
  const migrate = db.transaction(() => {
    for (const [name, imageUrl] of Object.entries(INVENTORY_ITEM_IMAGE_URLS)) {
      update.run(imageUrl, name);
    }
  });
  migrate();
}

/** Lazily and idempotently creates the inventory tables and seeds starter data. */
export function ensureInventoryTables(db: Db): Db {
  if (ensuredDatabases.has(db)) return db;

  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'box',
      color TEXT NOT NULL DEFAULT '#d97706',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES inventory_categories(id) ON DELETE CASCADE,
      room_id TEXT,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'package',
      image_url TEXT,
      shelf_label TEXT NOT NULL DEFAULT '',
      slot_order INTEGER NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'in_use', 'maintenance')),
      access_role TEXT NOT NULL DEFAULT 'Open to all',
      prerequisites TEXT NOT NULL DEFAULT '',
      setup_notes TEXT NOT NULL DEFAULT '',
      linked_post_slug TEXT,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_inventory_items_category ON inventory_items(category_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_items_shelf ON inventory_items(shelf_label);
    CREATE INDEX IF NOT EXISTS idx_inventory_items_status ON inventory_items(status);
  `);

  migrateInventoryImages(db);

  const existingCount = (
    db.prepare("SELECT COUNT(*) AS count FROM inventory_categories").get() as { count: number }
  ).count;
  if (existingCount === 0) {
    seedInventory(db);
  }

  ensuredDatabases.add(db);
  return db;
}

/* --------------------------------------------------------------------------
   Categories CRUD
   -------------------------------------------------------------------------- */

export function listInventoryCategories(): InventoryCategory[] {
  const db = ensureInventoryTables(getDb());
  const rows = db
    .prepare("SELECT * FROM inventory_categories ORDER BY sort_order ASC, name ASC")
    .all() as InventoryCategoryRow[];
  return rows.map(mapCategory);
}

export function getInventoryCategoryById(id: string): InventoryCategory | null {
  const db = ensureInventoryTables(getDb());
  const row = db
    .prepare("SELECT * FROM inventory_categories WHERE id = ?")
    .get(id) as InventoryCategoryRow | undefined;
  return row ? mapCategory(row) : null;
}

export function createInventoryCategory(
  input: InventoryCategoryInput,
): InventoryCategory {
  const db = ensureInventoryTables(getDb());
  const now = nowIso();
  const name = input.name.trim() || "Untitled Category";
  const slugBase = input.slug?.trim() ? input.slug : name;
  const category: InventoryCategory = {
    id: input.id?.trim() || `inv-cat-${randomUUID()}`,
    slug: uniqueCategorySlug(db, slugBase),
    name,
    description: input.description?.trim() ?? "",
    icon: input.icon?.trim() || "box",
    color: input.color?.trim() || "#d97706",
    sortOrder: input.sortOrder ?? 0,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO inventory_categories
      (id, slug, name, description, icon, color, sort_order, created_at, updated_at)
     VALUES (@id, @slug, @name, @description, @icon, @color, @sortOrder, @createdAt, @updatedAt)`,
  ).run(category);
  syncTableRowById(db, "inventory_categories", category.id);

  return category;
}

export function updateInventoryCategory(
  id: string,
  patch: InventoryCategoryPatch,
): InventoryCategory | null {
  const db = ensureInventoryTables(getDb());
  const existing = getInventoryCategoryById(id);
  if (!existing) return null;

  const name =
    patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name;
  const slugRequest =
    patch.slug !== undefined && patch.slug.trim() ? slugify(patch.slug) : existing.slug;
  const slug =
    slugRequest !== existing.slug
      ? uniqueCategorySlug(db, slugRequest, existing.id)
      : existing.slug;

  const next: InventoryCategory = {
    ...existing,
    name,
    slug,
    description:
      patch.description !== undefined ? patch.description.trim() : existing.description,
    icon: patch.icon !== undefined && patch.icon.trim() ? patch.icon.trim() : existing.icon,
    color: patch.color !== undefined && patch.color.trim() ? patch.color.trim() : existing.color,
    sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder,
    updatedAt: nowIso(),
  };

  db.prepare(
    `UPDATE inventory_categories SET
      slug = @slug, name = @name, description = @description, icon = @icon,
      color = @color, sort_order = @sortOrder, updated_at = @updatedAt
     WHERE id = @id`,
  ).run(next);
  syncTableRowById(db, "inventory_categories", next.id);

  return next;
}

export function deleteInventoryCategory(id: string): boolean {
  const db = ensureInventoryTables(getDb());
  const existing = db
    .prepare("SELECT id FROM inventory_categories WHERE id = ?")
    .get(id) as { id: string } | undefined;
  if (!existing) return false;

  const itemRows = db
    .prepare("SELECT id FROM inventory_items WHERE category_id = ?")
    .all(id) as Array<{ id: string }>;
  const remove = db.transaction(() => {
    db.prepare("DELETE FROM inventory_items WHERE category_id = ?").run(id);
    db.prepare("DELETE FROM inventory_categories WHERE id = ?").run(id);
  });
  remove();
  if (isPostgresEnabled()) {
    for (const row of itemRows) {
      deleteTableRowFromPg("inventory_items", row.id);
    }
    deleteTableRowFromPg("inventory_categories", id);
  }
  return true;
}

/* --------------------------------------------------------------------------
   Items CRUD & queries
   -------------------------------------------------------------------------- */

function itemMatchesQuery(
  item: InventoryItem,
  category: InventoryCategory | undefined,
  needle: string,
): boolean {
  const haystack = [
    item.name,
    item.shelfLabel,
    item.accessRole,
    item.prerequisites,
    item.setupNotes,
    item.description,
    item.linkedPostSlug ?? "",
    item.roomId ?? "",
    item.status,
    category?.name ?? "",
    category?.slug ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function listInventoryItems(options: {
  q?: string;
  categoryId?: string;
} = {}): InventoryItem[] {
  const db = ensureInventoryTables(getDb());
  const rows = options.categoryId
    ? (db
        .prepare(
          `SELECT i.* FROM inventory_items i
           JOIN inventory_categories c ON c.id = i.category_id
           WHERE i.category_id = ?
           ORDER BY c.sort_order ASC, i.slot_order ASC, i.name ASC`,
        )
        .all(options.categoryId) as InventoryItemRow[])
    : (db
        .prepare(
          `SELECT i.* FROM inventory_items i
           JOIN inventory_categories c ON c.id = i.category_id
           ORDER BY c.sort_order ASC, i.slot_order ASC, i.name ASC`,
        )
        .all() as InventoryItemRow[]);

  const items = rows.map(mapItem);
  const needle = options.q?.trim().toLowerCase();
  if (!needle) return items;

  const categories = listInventoryCategories();
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  return items.filter((item) =>
    itemMatchesQuery(item, categoryById.get(item.categoryId), needle),
  );
}

export function getInventoryItemById(id: string): InventoryItem | null {
  const db = ensureInventoryTables(getDb());
  const row = db
    .prepare("SELECT * FROM inventory_items WHERE id = ?")
    .get(id) as InventoryItemRow | undefined;
  return row ? mapItem(row) : null;
}

export function createInventoryItem(input: InventoryItemInput): InventoryItem {
  const db = ensureInventoryTables(getDb());
  const now = nowIso();
  const quantity =
    input.quantity === undefined ? 1 : Math.max(0, Math.floor(Number(input.quantity) || 0));
  const item: InventoryItem = {
    id: input.id?.trim() || `inv-item-${randomUUID()}`,
    categoryId: input.categoryId,
    roomId: input.roomId?.trim() || null,
    name: input.name.trim() || "Untitled Item",
    icon: input.icon?.trim() || "package",
    imageUrl: input.imageUrl?.trim() || null,
    shelfLabel: input.shelfLabel?.trim() ?? "",
    slotOrder: input.slotOrder ?? 0,
    quantity,
    status: isInventoryStatus(input.status) ? input.status : "available",
    accessRole: input.accessRole?.trim() || "Open to all",
    prerequisites: input.prerequisites?.trim() ?? "",
    setupNotes: input.setupNotes?.trim() ?? "",
    linkedPostSlug: input.linkedPostSlug?.trim() || null,
    description: input.description?.trim() ?? "",
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO inventory_items (
      id, category_id, room_id, name, icon, image_url, shelf_label, slot_order,
      quantity, status, access_role, prerequisites, setup_notes, linked_post_slug,
      description, created_at, updated_at
    ) VALUES (
      @id, @categoryId, @roomId, @name, @icon, @imageUrl, @shelfLabel, @slotOrder,
      @quantity, @status, @accessRole, @prerequisites, @setupNotes, @linkedPostSlug,
      @description, @createdAt, @updatedAt
    )`,
  ).run(item);
  syncTableRowById(db, "inventory_items", item.id);

  return item;
}

export function updateInventoryItem(
  id: string,
  patch: InventoryItemPatch,
): InventoryItem | null {
  const db = ensureInventoryTables(getDb());
  const existing = getInventoryItemById(id);
  if (!existing) return null;

  const quantity =
    patch.quantity !== undefined
      ? Math.max(0, Math.floor(Number(patch.quantity) || 0))
      : existing.quantity;

  const next: InventoryItem = {
    ...existing,
    categoryId:
      patch.categoryId !== undefined && patch.categoryId.trim()
        ? patch.categoryId.trim()
        : existing.categoryId,
    roomId: patch.roomId !== undefined ? patch.roomId?.trim() || null : existing.roomId,
    name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name,
    icon: patch.icon !== undefined && patch.icon.trim() ? patch.icon.trim() : existing.icon,
    imageUrl: patch.imageUrl !== undefined ? patch.imageUrl?.trim() || null : existing.imageUrl,
    shelfLabel:
      patch.shelfLabel !== undefined ? patch.shelfLabel.trim() : existing.shelfLabel,
    slotOrder: patch.slotOrder !== undefined ? patch.slotOrder : existing.slotOrder,
    quantity,
    status: patch.status !== undefined && isInventoryStatus(patch.status)
      ? patch.status
      : existing.status,
    accessRole:
      patch.accessRole !== undefined && patch.accessRole.trim()
        ? patch.accessRole.trim()
        : existing.accessRole,
    prerequisites:
      patch.prerequisites !== undefined ? patch.prerequisites.trim() : existing.prerequisites,
    setupNotes: patch.setupNotes !== undefined ? patch.setupNotes.trim() : existing.setupNotes,
    linkedPostSlug:
      patch.linkedPostSlug !== undefined
        ? patch.linkedPostSlug?.trim() || null
        : existing.linkedPostSlug,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    updatedAt: nowIso(),
  };

  db.prepare(
    `UPDATE inventory_items SET
      category_id = @categoryId, room_id = @roomId, name = @name, icon = @icon,
      image_url = @imageUrl, shelf_label = @shelfLabel, slot_order = @slotOrder,
      quantity = @quantity, status = @status, access_role = @accessRole,
      prerequisites = @prerequisites, setup_notes = @setupNotes,
      linked_post_slug = @linkedPostSlug, description = @description,
      updated_at = @updatedAt
     WHERE id = @id`,
  ).run(next);
  syncTableRowById(db, "inventory_items", next.id);

  return next;
}

export function deleteInventoryItem(id: string): boolean {
  const db = ensureInventoryTables(getDb());
  const result = db.prepare("DELETE FROM inventory_items WHERE id = ?").run(id);
  if (result.changes > 0 && isPostgresEnabled()) {
    deleteTableRowFromPg("inventory_items", id);
  }
  return result.changes > 0;
}

export function listInventory(options: {
  q?: string;
  category?: string;
} = {}): InventoryListResult {
  const categories = listInventoryCategories();
  const categoryFilter = options.category?.trim().toLowerCase();

  if (!categoryFilter) {
    return { categories, items: listInventoryItems({ q: options.q }) };
  }

  const matched = categories.find(
    (category) =>
      category.slug.toLowerCase() === categoryFilter ||
      category.id.toLowerCase() === categoryFilter,
  );
  if (!matched) {
    return { categories, items: [] };
  }
  return {
    categories,
    items: listInventoryItems({ q: options.q, categoryId: matched.id }),
  };
}

/* --------------------------------------------------------------------------
   Chat grounding helpers
   -------------------------------------------------------------------------- */

function formatRoomLabel(roomId: string | null): string {
  if (!roomId) return "";
  const room = getRoom(roomId);
  if (!room) return `room: ${roomId}`;
  return `${room.name} (${room.id})`;
}

/**
 * Compact plain-text summary of the full inventory catalog (categories, items,
 * shelf locations, quantities, statuses, access roles, prerequisites, setup
 * notes, and linked wiki posts) for the AI chat prompt.
 */
export function formatInventoryForChat(): string {
  const { categories, items } = listInventory();
  const lines: string[] = ["INVENTORY CATALOG — Valley of the Commons shared gear:"];

  for (const category of categories) {
    const categoryItems = items.filter((item) => item.categoryId === category.id);
    const roomLabels = Array.from(
      new Set(
        categoryItems
          .map((item) => formatRoomLabel(item.roomId))
          .filter((label) => label.length > 0),
      ),
    );
    lines.push("");
    lines.push(
      `## ${category.name} (slug: ${category.slug}; categoryId: ${category.id}${roomLabels.length > 0 ? `; room: ${roomLabels.join(", ")}` : ""})`,
    );
    if (category.description) lines.push(`Category: ${category.description}`);
    if (categoryItems.length === 0) {
      lines.push("- (no items)");
      continue;
    }
    for (const item of categoryItems) {
      const bits = [
        `- ${item.name}`,
        `shelf: ${item.shelfLabel || "unassigned"}`,
        `qty: ${item.quantity}`,
        `status: ${item.status}`,
        `access: ${item.accessRole || "unspecified"}`,
      ];
      if (item.prerequisites) bits.push(`prerequisites: ${item.prerequisites}`);
      if (item.setupNotes) bits.push(`setup: ${item.setupNotes}`);
      if (item.description) bits.push(`description: ${item.description}`);
      if (item.linkedPostSlug) bits.push(`linkedPostSlug: ${item.linkedPostSlug}`);
      lines.push(bits.join(" | "));
    }
  }

  return lines.join("\n");
}

export interface InventoryFallbackAnswer {
  answer: string;
  linkedPostSlugs: string[];
}

const INVENTORY_STOP_WORDS = new Set([
  "a", "about", "all", "an", "and", "any", "are", "as", "at", "be", "been", "before",
  "after", "but", "by", "can", "could", "did", "do", "does", "each", "every", "explain",
  "find", "for", "from", "get", "got", "had", "has", "have", "here", "how", "i", "if",
  "in", "into", "is", "it", "its", "just", "like", "many", "may", "me", "might", "more",
  "most", "much", "must", "my", "need", "no", "not", "of", "on", "only", "or", "other",
  "our", "over", "please", "question", "questions", "shall", "should", "so", "some",
  "such", "tell", "than", "that", "the", "their", "them", "then", "there", "these",
  "they", "this", "those", "to", "us", "use", "used", "using", "want", "was", "we",
  "were", "what", "when", "where", "which", "who", "why", "will", "with", "would",
  "you", "your", "available", "status", "located", "location", "keep", "kept",
]);

function normalizeToken(token: string): string {
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function inventoryTokens(text: string): string[] {
  const rawTokens = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/);
  const tokens: string[] = [];
  for (const raw of rawTokens) {
    if (raw.length < 2 || INVENTORY_STOP_WORDS.has(raw)) continue;
    const normalized = normalizeToken(raw);
    if (normalized.length < 2 || INVENTORY_STOP_WORDS.has(normalized)) continue;
    tokens.push(normalized);
  }
  return tokens;
}

function overlapScore(queryTokens: Set<string>, text: string): number {
  let shared = 0;
  for (const token of new Set(inventoryTokens(text))) {
    if (queryTokens.has(token)) shared += 1;
  }
  return shared;
}

function describeInventoryItem(
  item: InventoryItem,
  category: InventoryCategory | undefined,
): string {
  const roomLabel = item.roomId ? getRoom(item.roomId)?.name : null;
  const parts: string[] = [];
  const categoryName = category ? ` in ${category.name}` : "";
  const roomText = roomLabel ? ` in the ${roomLabel}` : "";
  const shelfText = item.shelfLabel ? ` on the ${item.shelfLabel}` : "";
  parts.push(
    `${item.name}${categoryName} is${shelfText}${roomText}. Quantity: ${item.quantity}. Status: ${item.status}. Access: ${item.accessRole || "unspecified"}.`,
  );
  if (item.prerequisites) parts.push(`Prerequisites: ${item.prerequisites}`);
  if (item.setupNotes) parts.push(`Setup notes: ${item.setupNotes}`);
  if (item.description) parts.push(item.description);
  return parts.join(" ");
}

function describeInventoryCategory(
  category: InventoryCategory,
  items: InventoryItem[],
): string {
  if (items.length === 0) {
    return `${category.name} currently has no items listed.`;
  }
  const summaries = items.map((item) => {
    const roomLabel = item.roomId ? getRoom(item.roomId)?.name : null;
    const roomText = roomLabel ? ` (${roomLabel})` : "";
    return `${item.name} — ${item.shelfLabel || "unassigned shelf"}${roomText}; qty ${item.quantity}; status ${item.status}; access: ${item.accessRole || "unspecified"}`;
  });
  const intro = category.description ? ` (${category.description})` : "";
  return `${category.name}${intro} has ${items.length} items: ${summaries.join("; ")}.`;
}

/**
 * Deterministic, grounded answer for common inventory questions, used by the
 * keyword chat fallback (and as a safety net when the LLM refuses). Matches
 * item names, category names, and shelf labels from the live inventory tables.
 */
export function findInventoryAnswer(question: string): InventoryFallbackAnswer | null {
  if (typeof question !== "string" || !question.trim()) return null;
  const queryTokens = new Set(inventoryTokens(question));
  if (queryTokens.size === 0) return null;

  const { categories, items } = listInventory();
  const categoryById = new Map(categories.map((category) => [category.id, category]));

  let bestItemScore = 0;
  const itemScores = new Map<InventoryItem, number>();
  for (const item of items) {
    const nameScore = overlapScore(queryTokens, item.name) * 4;
    const shelfScore = overlapScore(queryTokens, item.shelfLabel) * 2;
    const total = nameScore + shelfScore;
    if (total > 0) itemScores.set(item, total);
    if (total > bestItemScore) bestItemScore = total;
  }

  let bestCategory: InventoryCategory | null = null;
  let bestCategoryScore = 0;
  for (const category of categories) {
    const score = overlapScore(queryTokens, category.name) * 3;
    if (score > bestCategoryScore) {
      bestCategoryScore = score;
      bestCategory = category;
    }
  }

  if (bestItemScore >= 4 && bestItemScore >= bestCategoryScore) {
    const topItems = items
      .filter((item) => (itemScores.get(item) ?? 0) === bestItemScore)
      .slice(0, 3);
    if (topItems.length > 0) {
      const linked = Array.from(
        new Set(
          topItems
            .map((item) => item.linkedPostSlug)
            .filter((slug): slug is string => Boolean(slug)),
        ),
      );
      return {
        answer: topItems
          .map((item) => describeInventoryItem(item, categoryById.get(item.categoryId)))
          .join(" "),
        linkedPostSlugs: linked,
      };
    }
  }

  if (bestCategory && bestCategoryScore >= 3) {
    const categoryItems = items.filter((item) => item.categoryId === bestCategory.id);
    const linked = Array.from(
      new Set(
        categoryItems
          .map((item) => item.linkedPostSlug)
          .filter((slug): slug is string => Boolean(slug)),
      ),
    );
    return {
      answer: describeInventoryCategory(bestCategory, categoryItems),
      linkedPostSlugs: linked,
    };
  }

  if (queryTokens.has("inventory")) {
    const summary = categories
      .map((category) => {
        const count = items.filter((item) => item.categoryId === category.id).length;
        return `${category.name} (${count} items)`;
      })
      .join(", ");
    return {
      answer: `The Valley of the Commons shared inventory has ${categories.length} categories and ${items.length} items in total: ${summary}.`,
      linkedPostSlugs: [],
    };
  }

  return null;
}
