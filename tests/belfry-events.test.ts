import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as chatPost } from "@/app/api/chat/route";
import {
  clearBelfryEventsCache,
  formatLiveEventsKnowledgeText,
  getLiveBelfryEvents,
  getLiveEventSources,
  type LiveBelfryEvent,
} from "@/lib/belfry-events";
import {
  buildEventTimeframeAnswer,
  buildFallbackChatResponse,
  buildGroundedSystemPrompt,
  parseAndValidateChatResponse,
  REFUSAL_MESSAGE,
} from "@/lib/chat-grounding";
import { closeDb } from "@/lib/db";
import { getWebsiteKnowledgeText } from "@/lib/website-knowledge";

const EVENTS_URL = "https://belfry.valleyofthecommons.com/api/v1/events";

const LIVE_PAYLOAD = {
  events: [
    {
      d: "7rcvex",
      link: "valley-of-the-commons-summer-2027",
      url: "https://valleyofthecommons.com/events/valley-of-the-commons-summer-2027",
      title: "Valley of the Commons Summer 2027",
      description: "A summer of commoning in the Alps.",
      all_day: true,
      start: "2027-07-04",
      end: "2027-09-05",
      tz: "Europe/Vienna",
      location: "Commons Hub Austria",
      online: false,
      status: "scheduled",
      website: "https://www.valleyofthecommons.com",
      going: 1,
      going_count: null,
      hosts: [{ pubkey: "abc", name: "Nena", slug: "nena" }],
      tickets: [
        {
          title: "Standard",
          summary: "Standard ticket",
          left: 39,
          closed: true,
          price: { amount: "390", currency: "EUR" },
        },
      ],
    },
    {
      d: "online-1",
      title: "Online Skill Share",
      description: "  Learn things online.  ",
      all_day: false,
      start: "2026-12-30T18:00:00Z",
      end: "2026-12-30T20:00:00Z",
      tz: "UTC",
      location: "",
      online: true,
      status: "scheduled",
      url: "https://valleyofthecommons.com/events/online-skill-share",
      attendees: [{ name: "A" }, { name: "B" }],
      hosts: ["Mira", { name: "Tomas" }, null, 42],
      tickets: [],
    },
    {
      d: "minimal",
      title: "Minimal Event",
    },
    null,
    "not-an-event",
    { title: "   " },
  ],
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SOURDOUGH_EVENT: LiveBelfryEvent = {
  id: "sourdough-1",
  title: "Sourdough Fermentation Gathering",
  description: "Bring your starter and share a loaf.",
  start: "2026-12-28",
  end: "2026-12-28",
  tz: "Europe/Vienna",
  allDay: false,
  location: "Bregenzerwald Barn",
  online: false,
  status: "scheduled",
  url: "https://valleyofthecommons.com/events/sourdough-fermentation-gathering",
  website: "https://www.valleyofthecommons.com",
  goingCount: 12,
  hosts: ["Mira"],
  ticketsSummary: "Standard — 15 EUR",
};

const FAR_FUTURE_EVENT: LiveBelfryEvent = {
  ...SOURDOUGH_EVENT,
  id: "future-1",
  title: "Future Commons Summit",
  description: "A gathering far ahead in the valley.",
  start: "2099-06-01",
  end: "2099-06-03",
  location: "Commons Hub Austria",
  url: "https://valleyofthecommons.com/events/future-commons-summit",
};

const FAR_FUTURE_RAW_EVENT = {
  d: "future-1",
  title: "Future Commons Summit",
  description: "A gathering far ahead in the valley.",
  start: "2099-06-01",
  end: "2099-06-03",
  location: "Commons Hub Austria",
  online: false,
  status: "scheduled",
  url: "https://valleyofthecommons.com/events/future-commons-summit",
};

afterEach(() => {
  clearBelfryEventsCache();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("getLiveBelfryEvents parsing and fetching", () => {
  it("parses snake_case event fields defensively into LiveBelfryEvent objects", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(LIVE_PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    const events = await getLiveBelfryEvents();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(EVENTS_URL);
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).get("accept")).toBe("application/json");
    expect(init.signal).toBeInstanceOf(AbortSignal);

    expect(events).toHaveLength(3);
    expect(events[0]).toEqual({
      id: "7rcvex",
      title: "Valley of the Commons Summer 2027",
      description: "A summer of commoning in the Alps.",
      start: "2027-07-04",
      end: "2027-09-05",
      tz: "Europe/Vienna",
      allDay: true,
      location: "Commons Hub Austria",
      online: false,
      status: "scheduled",
      url: "https://valleyofthecommons.com/events/valley-of-the-commons-summer-2027",
      website: "https://www.valleyofthecommons.com",
      goingCount: 1,
      hosts: ["Nena"],
      ticketsSummary: "Standard — 390 EUR",
    });
    expect(events[1]).toMatchObject({
      id: "online-1",
      title: "Online Skill Share",
      description: "Learn things online.",
      allDay: false,
      location: "",
      online: true,
      goingCount: 2,
      hosts: ["Mira", "Tomas"],
      ticketsSummary: "",
    });
    expect(events[2]).toMatchObject({
      id: "minimal",
      title: "Minimal Event",
      description: "",
      start: "",
      end: "",
      tz: "",
      allDay: false,
      location: "",
      online: false,
      status: "",
      url: "",
      website: "",
      goingCount: null,
      hosts: [],
      ticketsSummary: "",
    });
  });

  it("honors BELFRY_EVENTS_URL (trimmed) and returns [] for malformed payloads", async () => {
    vi.stubEnv("BELFRY_EVENTS_URL", "  https://events.example.test/api  ");
    let requestedUrl = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return jsonResponse({ events: "nope" });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getLiveBelfryEvents()).resolves.toEqual([]);
    expect(requestedUrl).toBe("https://events.example.test/api");
  });

  it("returns [] instead of throwing on non-OK or invalid JSON responses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "down" }, 503))
      .mockResolvedValueOnce(
        new Response("not-json", { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(getLiveBelfryEvents()).resolves.toEqual([]);
    clearBelfryEventsCache();
    await expect(getLiveBelfryEvents()).resolves.toEqual([]);
  });
});

describe("getLiveBelfryEvents caching and resilience", () => {
  it("caches events for the configured TTL and refetches after expiry", async () => {
    vi.stubEnv("BELFRY_EVENTS_CACHE_TTL_MS", "1000");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const fetchMock = vi.fn(async () => jsonResponse(LIVE_PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    const first = await getLiveBelfryEvents();
    const second = await getLiveBelfryEvents();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);

    nowSpy.mockReturnValue(1_000_999);
    await getLiveBelfryEvents();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    nowSpy.mockReturnValue(1_001_000);
    await getLiveBelfryEvents();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("serves stale cached events when a refresh fails", async () => {
    vi.stubEnv("BELFRY_EVENTS_CACHE_TTL_MS", "1000");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(2_000_000);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(LIVE_PAYLOAD))
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(jsonResponse({ error: "bad gateway" }, 502));
    vi.stubGlobal("fetch", fetchMock);

    const fresh = await getLiveBelfryEvents();
    expect(fresh).toHaveLength(3);

    nowSpy.mockReturnValue(2_005_000);
    await expect(getLiveBelfryEvents()).resolves.toEqual(fresh);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await expect(getLiveBelfryEvents()).resolves.toEqual(fresh);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("is timeout resilient: uses AbortSignal.timeout(3000) and never throws", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("The operation was aborted.", "TimeoutError");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getLiveBelfryEvents()).resolves.toEqual([]);
    expect(timeoutSpy).toHaveBeenCalledWith(3000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clearBelfryEventsCache forces the next call to refetch", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(LIVE_PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);

    await getLiveBelfryEvents();
    await getLiveBelfryEvents();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clearBelfryEventsCache();
    await getLiveBelfryEvents();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("formatLiveEventsKnowledgeText and getLiveEventSources", () => {
  it("formats a concise factual live events section with event URLs and ticket info", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(LIVE_PAYLOAD)));
    const events = await getLiveBelfryEvents();

    const text = formatLiveEventsKnowledgeText(events);
    expect(text).toContain("Live Events from Belfry (valleyofthecommons.com/events)");
    expect(text).toContain("Valley of the Commons Summer 2027");
    expect(text).toContain("2027-07-04 – 2027-09-05 (all day) (Europe/Vienna)");
    expect(text).toContain("Location: Commons Hub Austria");
    expect(text).toContain("Status: scheduled");
    expect(text).toContain("Going: 1");
    expect(text).toContain("Tickets: Standard — 390 EUR");
    expect(text).toContain(
      "URL: https://valleyofthecommons.com/events/valley-of-the-commons-summer-2027",
    );
    expect(text).toContain("Location: online");
    expect(text).toContain("Hosts: Mira, Tomas");
    expect(formatLiveEventsKnowledgeText([])).toBe("");
  });

  it("builds website-kind sources with a fallback events page URL", () => {
    const events: LiveBelfryEvent[] = [
      SOURDOUGH_EVENT,
      { ...SOURDOUGH_EVENT, id: "no-url", title: "No URL Event", url: "" },
    ];
    expect(getLiveEventSources(events)).toEqual([
      {
        kind: "website",
        title: "Sourdough Fermentation Gathering",
        url: "https://valleyofthecommons.com/events/sourdough-fermentation-gathering",
      },
      {
        kind: "website",
        title: "No URL Event",
        url: "https://valleyofthecommons.com/events",
      },
    ]);
  });
});

describe("live event grounding, citations, and fallback", () => {
  const liveEventsText = formatLiveEventsKnowledgeText([SOURDOUGH_EVENT]);
  const liveEventSources = getLiveEventSources([SOURDOUGH_EVENT]);

  it("injects live events after website knowledge with citedUrls schema", () => {
    const prompt = buildGroundedSystemPrompt(
      getWebsiteKnowledgeText(),
      [],
      "text",
      liveEventsText,
    );
    expect(prompt).toContain("LIVE EVENTS FROM BELFRY");
    expect(prompt).toContain("Sourdough Fermentation Gathering");
    expect(prompt).toContain('"citedUrls": string[]');
    expect(prompt).toContain(REFUSAL_MESSAGE);
    const websiteIndex = prompt.indexOf("=== OFFICIAL WEBSITE FACTS");
    const liveIndex = prompt.indexOf("=== LIVE EVENTS FROM BELFRY");
    const wikiIndex = prompt.indexOf("=== WIKI POSTS");
    expect(liveIndex).toBeGreaterThan(websiteIndex);
    expect(liveIndex).toBeLessThan(wikiIndex);
  });

  it("validates a grounded answer citing only a live event URL", () => {
    const raw = JSON.stringify({
      answer:
        "The Sourdough Fermentation Gathering is on 2026-12-28 at Bregenzerwald Barn.",
      grounded: true,
      citedSlugs: [],
      citedWebsite: false,
      citedUrls: [
        "https://valleyofthecommons.com/events/sourdough-fermentation-gathering",
      ],
    });
    const result = parseAndValidateChatResponse(raw, [], liveEventSources);
    expect(result.grounded).toBe(true);
    expect(result.sources).toEqual([
      {
        kind: "website",
        title: "Sourdough Fermentation Gathering",
        url: "https://valleyofthecommons.com/events/sourdough-fermentation-gathering",
      },
    ]);
  });

  it("drops unknown or duplicate citedUrls and refuses when only unknown URLs are cited", () => {
    const mixedRaw = JSON.stringify({
      answer: "It is on 2026-12-28.",
      grounded: true,
      citedSlugs: [],
      citedWebsite: false,
      citedUrls: [
        "https://evil.example/events/fake",
        "https://valleyofthecommons.com/events/sourdough-fermentation-gathering",
        "https://valleyofthecommons.com/events/sourdough-fermentation-gathering",
      ],
    });
    const mixed = parseAndValidateChatResponse(mixedRaw, [], liveEventSources);
    expect(mixed.grounded).toBe(true);
    expect(mixed.sources).toHaveLength(1);
    expect(mixed.sources[0]?.url).toBe(SOURDOUGH_EVENT.url);

    const unknownRaw = JSON.stringify({
      answer: "It is on 2026-12-28.",
      grounded: true,
      citedSlugs: [],
      citedWebsite: false,
      citedUrls: ["https://evil.example/events/fake"],
    });
    expect(parseAndValidateChatResponse(unknownRaw, [], liveEventSources)).toEqual({
      answer: REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
    });
  });

  it("matches fallback answers on event titles and locations", () => {
    const titleResult = buildFallbackChatResponse(
      "When is the Sourdough Fermentation Gathering?",
      getWebsiteKnowledgeText(),
      [],
      [SOURDOUGH_EVENT],
    );
    expect(titleResult.grounded).toBe(true);
    expect(titleResult.answer).toContain("Sourdough Fermentation Gathering");
    expect(titleResult.answer).toContain("2026-12-28");
    expect(titleResult.sources).toContainEqual({
      kind: "website",
      title: "Sourdough Fermentation Gathering",
      url: SOURDOUGH_EVENT.url,
    });

    const locationResult = buildFallbackChatResponse(
      "What happens at the Bregenzerwald Barn?",
      getWebsiteKnowledgeText(),
      [],
      [SOURDOUGH_EVENT],
    );
    expect(locationResult.grounded).toBe(true);
    expect(locationResult.answer).toContain("Bregenzerwald Barn");
    expect(locationResult.sources).toContainEqual({
      kind: "website",
      title: "Sourdough Fermentation Gathering",
      url: SOURDOUGH_EVENT.url,
    });

    const refusal = buildFallbackChatResponse(
      "Who won the 2022 World Cup?",
      getWebsiteKnowledgeText(),
      [],
      [SOURDOUGH_EVENT],
    );
    expect(refusal).toEqual({ answer: REFUSAL_MESSAGE, grounded: false, sources: [] });
  });
});

describe("timeframe-aware event answers", () => {
  const now = new Date("2026-12-22T12:00:00Z");

  it("names the next upcoming event when none fall in the requested timeframe", () => {
    const result = buildEventTimeframeAnswer(
      "What events are happening this week?",
      [SOURDOUGH_EVENT],
      now,
    );
    expect(result).not.toBeNull();
    expect(result?.grounded).toBe(true);
    expect(result?.answer).not.toBe(REFUSAL_MESSAGE);
    expect(result?.answer).toContain("no events scheduled this week");
    expect(result?.answer).toContain("Sourdough Fermentation Gathering");
    expect(result?.answer).toContain("2026-12-28");
    expect(result?.answer).toContain(SOURDOUGH_EVENT.url);
    expect(result?.sources).toEqual([
      {
        kind: "website",
        title: "Sourdough Fermentation Gathering",
        url: SOURDOUGH_EVENT.url,
      },
    ]);
  });

  it("lists events that do fall inside the requested timeframe", () => {
    const result = buildEventTimeframeAnswer(
      "What events are happening this week?",
      [SOURDOUGH_EVENT],
      new Date("2026-12-28T10:00:00Z"),
    );
    expect(result).not.toBeNull();
    expect(result?.grounded).toBe(true);
    expect(result?.answer).toContain("Sourdough Fermentation Gathering");
    expect(result?.answer).toContain("2026-12-28");
    expect(result?.sources).toContainEqual({
      kind: "website",
      title: "Sourdough Fermentation Gathering",
      url: SOURDOUGH_EVENT.url,
    });
  });

  it("returns null for non-timeframe or non-event questions", () => {
    expect(
      buildEventTimeframeAnswer("Who won the 2022 World Cup?", [SOURDOUGH_EVENT], now),
    ).toBeNull();
    expect(
      buildEventTimeframeAnswer(
        "Tell me about the Sourdough Fermentation Gathering",
        [SOURDOUGH_EVENT],
        now,
      ),
    ).toBeNull();
  });

  it("never refuses a timeframe event question in the keyword fallback", () => {
    const result = buildFallbackChatResponse(
      "What events are happening this week?",
      getWebsiteKnowledgeText(),
      [],
      [FAR_FUTURE_EVENT],
    );
    expect(result.grounded).toBe(true);
    expect(result.answer).not.toBe(REFUSAL_MESSAGE);
    expect(result.answer).toContain("no events scheduled this week");
    expect(result.answer).toContain("Future Commons Summit");
    expect(result.answer).toContain("2099-06-01");
    expect(result.answer).toContain(FAR_FUTURE_EVENT.url);
    expect(result.sources).toEqual([
      {
        kind: "website",
        title: "Future Commons Summit",
        url: FAR_FUTURE_EVENT.url,
      },
    ]);
  });
});

describe("POST /api/chat live events wiring", () => {
  let dataDir = "";

  beforeEach(() => {
    clearBelfryEventsCache();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_SECRET", "chat-test-secret-0123456789abcdef0123456789abcdef");
    vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv(
      "DATA_DIR",
      (dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-events-test-"))),
    );
    closeDb();
  });

  afterEach(() => {
    clearBelfryEventsCache();
    closeDb();
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it("grounds fallback answers on the live Belfry events feed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === EVENTS_URL) {
          return jsonResponse({ events: [LIVE_PAYLOAD.events[0]] });
        }
        throw new Error("offline");
      }),
    );

    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: "When is the Valley of the Commons Summer 2027 event?",
      }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("Valley of the Commons Summer 2027");
    expect(body.sources).toContainEqual({
      kind: "website",
      title: "Valley of the Commons Summer 2027",
      url: "https://valleyofthecommons.com/events/valley-of-the-commons-summer-2027",
    });
  });

  it("answers 'What events are happening this week?' with the next upcoming event instead of refusing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === EVENTS_URL) {
          return jsonResponse({ events: [FAR_FUTURE_RAW_EVENT] });
        }
        throw new Error("offline");
      }),
    );

    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What events are happening this week?" }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.grounded).toBe(true);
    expect(body.answer).not.toBe(REFUSAL_MESSAGE);
    expect(body.answer).toContain("no events scheduled this week");
    expect(body.answer).toContain("Future Commons Summit");
    expect(body.answer).toContain("2099-06-01");
    expect(body.answer).toContain(FAR_FUTURE_EVENT.url);
    expect(body.sources).toContainEqual({
      kind: "website",
      title: "Future Commons Summit",
      url: FAR_FUTURE_EVENT.url,
    });
  });

  it("overrides an LLM refusal for a timeframe event question using the live feed", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === EVENTS_URL) {
          return jsonResponse({ events: [FAR_FUTURE_RAW_EVENT] });
        }
        if (url === "https://api.groq.com/openai/v1/chat/completions") {
          return jsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: REFUSAL_MESSAGE,
                    grounded: false,
                    citedSlugs: [],
                    citedWebsite: false,
                    citedUrls: [],
                  }),
                },
              },
            ],
          });
        }
        throw new Error("offline");
      }),
    );

    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What events are happening this week?" }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("groq");
    expect(body.grounded).toBe(true);
    expect(body.answer).not.toBe(REFUSAL_MESSAGE);
    expect(body.answer).toContain("Future Commons Summit");
    expect(body.answer).toContain(FAR_FUTURE_EVENT.url);
    expect(body.sources).toContainEqual({
      kind: "website",
      title: "Future Commons Summit",
      url: FAR_FUTURE_EVENT.url,
    });
  });
});
