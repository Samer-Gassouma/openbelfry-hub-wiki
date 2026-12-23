import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as timelineGet } from "@/app/api/timeline/route";
import { clearBelfryEventsCache } from "@/lib/belfry-events";
import { closeDb, createWikiPage } from "@/lib/db";
import { getTimelineEvents, type TimelineEvent } from "@/lib/timeline";

const EVENTS_URL = "https://belfry.valleyofthecommons.com/api/v1/events";
const NOW = new Date("2026-12-22T12:00:00Z");

function rawLiveEvent(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    d: id,
    title: "Sample Event",
    description: "Sample description",
    start: "2027-01-01",
    end: "2027-01-01",
    all_day: true,
    location: "Commons Hub Austria",
    online: false,
    status: "scheduled",
    url: `https://valleyofthecommons.com/events/${id}`,
    ...overrides,
  };
}

function mockLiveFeed(events: Record<string, unknown>[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === EVENTS_URL) {
        return new Response(JSON.stringify({ events }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${String(input)}`);
    }),
  );
}

function startMs(event: TimelineEvent): number {
  return Date.parse(
    event.startDate.length === 10
      ? `${event.startDate}T00:00:00Z`
      : event.startDate,
  );
}

let dataDir = "";

beforeEach(() => {
  clearBelfryEventsCache();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv(
    "SESSION_SECRET",
    "timeline-test-secret-0123456789abcdef0123456789abcdef",
  );
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv(
    "DATA_DIR",
    (dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-timeline-"))),
  );
  closeDb();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
});

afterEach(() => {
  clearBelfryEventsCache();
  closeDb();
  vi.unstubAllGlobals();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("getTimelineEvents status classification", () => {
  it("classifies past, happening, and upcoming events relative to now", async () => {
    mockLiveFeed([
      rawLiveEvent("past-day", {
        title: "Winter Solstice Supper",
        description: "Soup and bread on the shortest day.",
        start: "2026-12-20",
        end: "2026-12-20",
        location: "Main Hall",
      }),
      rawLiveEvent("today-allday", {
        title: "Open House & Soup Lunch",
        start: "2026-12-22",
        end: "2026-12-22",
        location: "Community Kitchen",
      }),
      rawLiveEvent("spanning", {
        title: "December Deep Work Week",
        start: "2026-12-20",
        end: "2026-12-24",
        location: "Quiet Coworking",
      }),
      rawLiveEvent("later-today", {
        title: "Evening Lantern Walk",
        start: "2026-12-22T18:00:00Z",
        end: "2026-12-22T20:00:00Z",
        location: "Outdoor Courtyard",
        all_day: false,
      }),
      rawLiveEvent("earlier-today", {
        title: "Morning Bread Bake",
        start: "2026-12-22T08:00:00Z",
        end: "2026-12-22T10:00:00Z",
        location: "Community Kitchen",
        all_day: false,
      }),
      rawLiveEvent("upcoming", {
        title: "New Year Skill Share",
        start: "2027-01-10T10:00:00Z",
        end: "2027-01-10T12:00:00Z",
        location: "Main Hall",
        all_day: false,
      }),
    ]);

    const { events, liveCount, updatedAt } = await getTimelineEvents(NOW);
    expect(liveCount).toBe(6);
    expect(updatedAt).toBe(NOW.toISOString());

    const byTitle = (title: string) =>
      events.find((event) => event.title === title);

    expect(byTitle("Winter Solstice Supper")?.status).toBe("past");
    expect(byTitle("Winter Solstice Supper")?.dateLabel).toBe("Dec 20, 2026");
    expect(byTitle("Open House & Soup Lunch")?.status).toBe("happening");
    expect(byTitle("Open House & Soup Lunch")?.dateLabel).toBe("Dec 22, 2026");
    expect(byTitle("December Deep Work Week")?.status).toBe("happening");
    expect(byTitle("December Deep Work Week")?.dateLabel).toBe(
      "Dec 20 – Dec 24, 2026",
    );
    expect(byTitle("Evening Lantern Walk")?.status).toBe("upcoming");
    expect(byTitle("Morning Bread Bake")?.status).toBe("past");
    expect(byTitle("New Year Skill Share")?.status).toBe("upcoming");

    // Curated milestones are classified relative to the same "now".
    expect(byTitle("Autumn 2026 Valley Gathering")?.status).toBe("past");
    expect(
      byTitle("Summer 2027 Valley of the Commons Edition")?.status,
    ).toBe("upcoming");
  });

  it("treats the exact start and end instants as happening", async () => {
    mockLiveFeed([
      rawLiveEvent("starts-now", {
        title: "Starts Right Now",
        start: "2026-12-22T12:00:00Z",
        end: "2026-12-22T14:00:00Z",
        all_day: false,
      }),
      rawLiveEvent("ends-now", {
        title: "Ends Right Now",
        start: "2026-12-22T10:00:00Z",
        end: "2026-12-22T12:00:00Z",
        all_day: false,
      }),
      rawLiveEvent("ended-just-before", {
        title: "Ended Just Before",
        start: "2026-12-22T10:00:00Z",
        end: "2026-12-22T11:59:59Z",
        all_day: false,
      }),
      rawLiveEvent("starts-just-after", {
        title: "Starts Just After",
        start: "2026-12-22T12:00:01Z",
        end: "2026-12-22T14:00:00Z",
        all_day: false,
      }),
    ]);

    const { events } = await getTimelineEvents(NOW);
    const byTitle = (title: string) =>
      events.find((event) => event.title === title);

    expect(byTitle("Starts Right Now")?.status).toBe("happening");
    expect(byTitle("Ends Right Now")?.status).toBe("happening");
    expect(byTitle("Ended Just Before")?.status).toBe("past");
    expect(byTitle("Starts Just After")?.status).toBe("upcoming");
  });
});

describe("getTimelineEvents graceful fallback", () => {
  it("returns curated milestones when the live feed fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );

    const { events, liveCount } = await getTimelineEvents(NOW);

    expect(liveCount).toBe(0);
    expect(events.length).toBeGreaterThanOrEqual(5);
    expect(events.every((event) => event.source !== "live_feed")).toBe(true);

    const titles = events.map((event) => event.title);
    expect(titles).toContain("Summer 2025 Inaugural Residency");
    expect(titles).toContain(
      "Autumn 2025 Alpine Harvest & Convivial Tech Week",
    );
    expect(titles).toContain("Spring 2026 Open Commons Workshop");
    expect(titles).toContain("Autumn 2026 Valley Gathering");
    expect(titles).toContain("Summer 2027 Valley of the Commons Edition");

    const pastMilestones = events.filter(
      (event) =>
        event.source === "milestone" &&
        event.title !== "Summer 2027 Valley of the Commons Edition",
    );
    expect(pastMilestones.every((event) => event.status === "past")).toBe(true);
  });
});

describe("getTimelineEvents wiki inclusion and deduplication", () => {
  it("includes published wiki posts filed under events categories", async () => {
    createWikiPage({
      slug: "spring-2027-commoning-retreat",
      title: "Spring 2027 Commoning Retreat",
      summary: "A weekend of shared practice and trail walks at Commons Hub.",
      markdownBody: "Join us 2027-05-14 to 2027-05-16 in the alpine valley.",
      category: "Events & Gatherings",
      categoryId: "cat-updates",
      roomId: "commons-hub",
    });
    createWikiPage({
      slug: "solstice-potluck",
      title: "Solstice Potluck",
      summary: "Mark the shortest day on 2026-12-20 with soup and music.",
      category: "Events & Gatherings",
      categoryId: "cat-updates",
      roomId: "commons-hub",
    });
    createWikiPage({
      slug: "kitchen-notes",
      title: "Kitchen Notes",
      summary: "Not an event — just notes about the coffee bar.",
      category: "equipment",
      roomId: "commons-hub",
    });

    const { events, liveCount } = await getTimelineEvents(NOW);
    expect(liveCount).toBe(0);

    const retreat = events.find(
      (event) => event.relatedPostSlug === "spring-2027-commoning-retreat",
    );
    expect(retreat).toMatchObject({
      title: "Spring 2027 Commoning Retreat",
      source: "wiki_post",
      href: "/wiki/spring-2027-commoning-retreat",
      external: false,
      startDate: "2027-05-14",
      endDate: "2027-05-16",
      dateLabel: "May 14 – May 16, 2027",
      status: "upcoming",
      location: "Commons Hub, Austria",
    });

    const potluck = events.find(
      (event) => event.relatedPostSlug === "solstice-potluck",
    );
    expect(potluck).toMatchObject({
      source: "wiki_post",
      startDate: "2026-12-20",
      status: "past",
      href: "/wiki/solstice-potluck",
    });

    expect(
      events.some((event) => event.relatedPostSlug === "kitchen-notes"),
    ).toBe(false);
  });

  it("deduplicates live events against wiki posts and milestones while preserving all live events", async () => {
    mockLiveFeed([
      rawLiveEvent("summer-2027", {
        title: "Valley of the Commons Summer 2027",
        start: "2027-07-04",
        end: "2027-09-05",
      }),
      rawLiveEvent("autumn-2026", {
        title: "Autumn 2026 Valley Gathering",
        start: "2026-09-14",
        end: "2026-09-27",
      }),
      rawLiveEvent("ski-tour", {
        title: "Community Ski Tour",
        start: "2027-02-06",
        end: "2027-02-07",
      }),
    ]);
    createWikiPage({
      slug: "valley-of-the-commons-summer-2027",
      title: "Valley of the Commons Summer 2027",
      summary: "A duplicate wiki post for the upcoming summer edition.",
      markdownBody: "Dates: 2027-07-04 to 2027-09-05.",
      category: "Events & Gatherings",
    });

    const { events, liveCount } = await getTimelineEvents(NOW);

    expect(liveCount).toBe(3);
    expect(events.filter((event) => event.source === "live_feed")).toHaveLength(
      3,
    );
    expect(
      events.filter((event) => event.source === "live_feed").map((e) => e.title),
    ).toEqual(
      expect.arrayContaining([
        "Valley of the Commons Summer 2027",
        "Autumn 2026 Valley Gathering",
        "Community Ski Tour",
      ]),
    );

    // Milestone + wiki duplicates collapse into the single live event.
    const summerMatches = events.filter((event) =>
      /summer 2027/i.test(event.title),
    );
    expect(summerMatches).toHaveLength(1);
    expect(summerMatches[0]).toMatchObject({
      source: "live_feed",
      title: "Valley of the Commons Summer 2027",
      status: "upcoming",
    });
    // Metadata from the curated milestone is folded into the surviving event.
    expect(summerMatches[0]?.relatedPostSlug).toBe(
      "welcome-to-valley-of-the-commons",
    );

    const autumnMatches = events.filter(
      (event) => event.title === "Autumn 2026 Valley Gathering",
    );
    expect(autumnMatches).toHaveLength(1);
    expect(autumnMatches[0]?.source).toBe("live_feed");

    // The wiki duplicate does not add a fourth copy of the summer edition.
    expect(
      events.some(
        (event) =>
          event.source === "wiki_post" &&
          event.relatedPostSlug === "valley-of-the-commons-summer-2027",
      ),
    ).toBe(false);
  });
});

describe("getTimelineEvents chronological ordering", () => {
  it("orders happening/upcoming soonest-first before past events newest-first", async () => {
    mockLiveFeed([
      rawLiveEvent("past-old", {
        title: "Old Winter Gathering",
        start: "2025-01-10",
        end: "2025-01-11",
      }),
      rawLiveEvent("past-recent", {
        title: "Recent December Gathering",
        start: "2026-12-01",
        end: "2026-12-02",
      }),
      rawLiveEvent("upcoming-later", {
        title: "Later Summer Gathering",
        start: "2027-08-01",
        end: "2027-08-02",
      }),
      rawLiveEvent("upcoming-sooner", {
        title: "Sooner January Gathering",
        start: "2027-01-05",
        end: "2027-01-06",
      }),
      rawLiveEvent("happening-now", {
        title: "Happening This Week",
        start: "2026-12-21",
        end: "2026-12-23",
      }),
    ]);

    const { events } = await getTimelineEvents(NOW);

    const rank: Record<TimelineEvent["status"], number> = {
      happening: 0,
      upcoming: 1,
      past: 2,
    };
    for (let index = 1; index < events.length; index += 1) {
      const previous = events[index - 1];
      const current = events[index];
      expect(rank[current.status]).toBeGreaterThanOrEqual(rank[previous.status]);
      if (previous.status === current.status && previous.status !== "past") {
        expect(startMs(current)).toBeGreaterThanOrEqual(startMs(previous));
      }
      if (previous.status === "past" && current.status === "past") {
        expect(startMs(current)).toBeLessThanOrEqual(startMs(previous));
      }
    }

    const indexOf = (title: string) =>
      events.findIndex((event) => event.title === title);
    expect(indexOf("Happening This Week")).toBeLessThan(
      indexOf("Sooner January Gathering"),
    );
    expect(indexOf("Sooner January Gathering")).toBeLessThan(
      indexOf("Later Summer Gathering"),
    );
    expect(indexOf("Later Summer Gathering")).toBeLessThan(
      indexOf("Recent December Gathering"),
    );
    expect(indexOf("Recent December Gathering")).toBeLessThan(
      indexOf("Old Winter Gathering"),
    );
  });
});

describe("GET /api/timeline", () => {
  it("returns the public timeline payload with no-store headers", async () => {
    mockLiveFeed([
      rawLiveEvent("api-live", {
        title: "API Live Gathering",
        start: "2027-03-01",
        end: "2027-03-02",
      }),
    ]);

    const response = await timelineGet();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = (await response.json()) as {
      events: TimelineEvent[];
      liveCount: number;
      updatedAt: string;
    };
    expect(Array.isArray(body.events)).toBe(true);
    expect(body.events.length).toBeGreaterThanOrEqual(5);
    expect(body.liveCount).toBe(1);
    expect(typeof body.updatedAt).toBe("string");
    expect(body.events.some((event) => event.title === "API Live Gathering")).toBe(
      true,
    );
    for (const event of body.events) {
      expect(typeof event.id).toBe("string");
      expect(typeof event.title).toBe("string");
      expect(typeof event.dateLabel).toBe("string");
      expect(["upcoming", "happening", "past"]).toContain(event.status);
      expect(["live_feed", "wiki_post", "milestone"]).toContain(event.source);
    }
  });
});
