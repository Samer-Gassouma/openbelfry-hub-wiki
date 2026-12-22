/**
 * Live events feed from the Belfry events API.
 *
 * The feed is advisory context for the grounded chat assistant: it is fetched
 * with a short timeout, cached in memory, and never allowed to throw. When the
 * upstream API fails, the last cached events are returned (stale-while-error).
 */

export interface LiveBelfryEvent {
  id: string;
  title: string;
  description: string;
  start: string;
  end: string;
  tz: string;
  allDay: boolean;
  location: string;
  online: boolean;
  status: string;
  url: string;
  website: string;
  goingCount: number | null;
  hosts: string[];
  ticketsSummary: string;
}

export interface LiveEventSource {
  kind: "website";
  title: string;
  url: string;
}

const DEFAULT_BELFRY_EVENTS_URL =
  "https://belfry.valleyofthecommons.com/api/v1/events";
const FALLBACK_EVENTS_PAGE_URL = "https://valleyofthecommons.com/events";
const DEFAULT_CACHE_TTL_MS = 120_000;
const FETCH_TIMEOUT_MS = 3_000;
const DESCRIPTION_EXCERPT_CHARS = 280;

interface BelfryEventsCache {
  events: LiveBelfryEvent[] | null;
  fetchedAt: number;
}

let cache: BelfryEventsCache = { events: null, fetchedAt: 0 };

/** Clears the in-memory events cache. Intended for tests. */
export function clearBelfryEventsCache(): void {
  cache = { events: null, fetchedAt: 0 };
}

function getEventsUrl(): string {
  return process.env.BELFRY_EVENTS_URL?.trim() || DEFAULT_BELFRY_EVENTS_URL;
}

function getCacheTtlMs(): number {
  const raw = process.env.BELFRY_EVENTS_CACHE_TTL_MS?.trim();
  if (!raw) return DEFAULT_CACHE_TTL_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_CACHE_TTL_MS;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNonNegativeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
  }
  return null;
}

function parseGoingCount(record: Record<string, unknown>): number | null {
  const goingCount = asNonNegativeInt(record.going_count);
  if (goingCount !== null) return goingCount;
  if (Array.isArray(record.attendees)) return record.attendees.length;
  const attendees = asNonNegativeInt(record.attendees);
  if (attendees !== null) return attendees;
  return asNonNegativeInt(record.going);
}

function parseHosts(record: Record<string, unknown>): string[] {
  const source = Array.isArray(record.hosts)
    ? record.hosts
    : Array.isArray(record.hosted_by)
      ? record.hosted_by
      : [];
  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const entry of source) {
    let name = "";
    if (typeof entry === "string") {
      name = entry.trim();
    } else if (entry !== null && typeof entry === "object") {
      const host = entry as Record<string, unknown>;
      name =
        asString(host.name) ||
        asString(host.display_name) ||
        asString(host.title) ||
        asString(host.username) ||
        asString(host.slug);
    }
    if (!name || seen.has(name)) continue;
    seen.add(name);
    hosts.push(name);
  }
  return hosts;
}

function parseTicketPrice(ticket: Record<string, unknown>): string {
  const price = ticket.price;
  if (price !== null && typeof price === "object") {
    const record = price as Record<string, unknown>;
    const amount =
      typeof record.amount === "number" || typeof record.amount === "string"
        ? String(record.amount).trim()
        : "";
    const currency = asString(record.currency);
    if (amount) return currency ? `${amount} ${currency}` : amount;
  } else if (typeof price === "string" || typeof price === "number") {
    return String(price).trim();
  }
  if (Array.isArray(ticket.prices) && ticket.prices.length > 0) {
    const first = ticket.prices[0];
    if (first !== null && typeof first === "object") {
      const priceText = parseTicketPrice({ price: first });
      if (priceText) return priceText;
    }
  }
  return "";
}

function parseTicketsSummary(record: Record<string, unknown>): string {
  if (!Array.isArray(record.tickets)) return "";
  const parts: string[] = [];
  for (const entry of record.tickets) {
    if (typeof entry === "string") {
      const text = entry.trim();
      if (text) parts.push(text);
      continue;
    }
    if (entry === null || typeof entry !== "object") continue;
    const ticket = entry as Record<string, unknown>;
    const title = asString(ticket.title) || asString(ticket.summary) || "Ticket";
    const price = parseTicketPrice(ticket);
    parts.push(price ? `${title} — ${price}` : title);
  }
  return parts.join("; ");
}

function parseEvent(raw: unknown): LiveBelfryEvent | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  const title = asString(record.title) || asString(record.summary);
  const id =
    asString(record.d) ||
    asString(record.id) ||
    asString(record.link) ||
    asString(record.url);
  if (!title && !id) return null;

  const locationRaw = record.location;
  let location = asString(locationRaw);
  if (!location && locationRaw !== null && typeof locationRaw === "object") {
    const loc = locationRaw as Record<string, unknown>;
    location = asString(loc.name) || asString(loc.title) || asString(loc.address);
  }

  return {
    id: id || title,
    title: title || "Untitled event",
    description: asString(record.description),
    start: asString(record.start),
    end: asString(record.end),
    tz: asString(record.tz),
    allDay: record.all_day === true || record.allDay === true,
    location,
    online: record.online === true,
    status: asString(record.status),
    url: asString(record.url),
    website: asString(record.website),
    goingCount: parseGoingCount(record),
    hosts: parseHosts(record),
    ticketsSummary: parseTicketsSummary(record),
  };
}

function parseEventsPayload(payload: unknown): LiveBelfryEvent[] {
  if (payload === null || typeof payload !== "object") return [];
  const eventsRaw = (payload as Record<string, unknown>).events;
  if (!Array.isArray(eventsRaw)) return [];
  const events: LiveBelfryEvent[] = [];
  for (const raw of eventsRaw) {
    const event = parseEvent(raw);
    if (event) events.push(event);
  }
  return events;
}

/** Fetches live events with an in-memory TTL cache. Never throws. */
export async function getLiveBelfryEvents(): Promise<LiveBelfryEvent[]> {
  const ttlMs = getCacheTtlMs();
  if (cache.events !== null && Date.now() - cache.fetchedAt < ttlMs) {
    return cache.events;
  }

  try {
    const response = await fetch(getEventsUrl(), {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Belfry events request failed: HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    const events = parseEventsPayload(payload);
    cache = { events, fetchedAt: Date.now() };
    return events;
  } catch {
    return cache.events ?? [];
  }
}

function formatEventDates(event: LiveBelfryEvent): string {
  let dates = event.start;
  if (event.end && event.end !== event.start) {
    dates = event.start ? `${event.start} – ${event.end}` : event.end;
  }
  if (!dates) dates = "(date not specified)";
  if (event.allDay) dates += " (all day)";
  if (event.tz) dates += ` (${event.tz})`;
  return dates;
}

function excerpt(text: string, maxChars: number): string {
  const singleLine = text.trim().replace(/\s+/g, " ");
  return singleLine.length > maxChars
    ? `${singleLine.slice(0, maxChars - 3).trimEnd()}...`
    : singleLine;
}

/** Formats live events into a concise factual prompt section. */
export function formatLiveEventsKnowledgeText(events: LiveBelfryEvent[]): string {
  if (!Array.isArray(events) || events.length === 0) return "";
  const lines: string[] = ["# Live Events from Belfry (valleyofthecommons.com/events)"];
  for (const event of events) {
    lines.push("");
    lines.push(`## ${event.title || "Untitled event"}`);
    lines.push(`Dates: ${formatEventDates(event)}`);
    const locationParts: string[] = [];
    if (event.location) locationParts.push(event.location);
    if (event.online) locationParts.push("online");
    lines.push(`Location: ${locationParts.join(" · ") || "Not specified"}`);
    if (event.status) lines.push(`Status: ${event.status}`);
    if (event.description) {
      lines.push(`Description: ${excerpt(event.description, DESCRIPTION_EXCERPT_CHARS)}`);
    }
    if (event.goingCount !== null) lines.push(`Going: ${event.goingCount}`);
    if (event.ticketsSummary) lines.push(`Tickets: ${event.ticketsSummary}`);
    if (event.hosts.length > 0) lines.push(`Hosts: ${event.hosts.join(", ")}`);
    lines.push(`URL: ${event.url || FALLBACK_EVENTS_PAGE_URL}`);
  }
  return lines.join("\n");
}

/** Returns citable website sources for the provided live events. */
export function getLiveEventSources(events: LiveBelfryEvent[]): LiveEventSource[] {
  if (!Array.isArray(events)) return [];
  const sources: LiveEventSource[] = [];
  const seenUrls = new Set<string>();
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const url = event.url?.trim() || FALLBACK_EVENTS_PAGE_URL;
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    sources.push({
      kind: "website",
      title: event.title?.trim() || "Belfry event",
      url,
    });
  }
  return sources;
}
