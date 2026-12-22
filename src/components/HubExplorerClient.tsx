"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Room, WikiPage } from "@/lib/db";
import {
  CATEGORY_FILTERS,
  categoryClass,
  categoryLabel,
  formatDate,
  isOutdoorPage,
  roleClass,
  type SearchResponse,
  type SearchResultItem,
} from "@/lib/hub-constants";

import { HubMap3D } from "./HubMap3D";

interface HubExplorerClientProps {
  rooms: Room[];
  pages: WikiPage[];
}

type ExplorerPage = WikiPage & { score?: number };

export function HubExplorerClient({ rooms, pages }: HubExplorerClientProps) {
  const [category, setCategory] = useState("all");
  const [roomFilter, setRoomFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultItem[] | null>(null);
  const [source, setSource] = useState<"qdrant" | "sqlite-fallback" | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const mapSectionRef = useRef<HTMLElement | null>(null);

  const roomMap = useMemo(() => {
    const map = new Map<string, Room>();
    for (const room of rooms) map.set(room.id, room);
    return map;
  }, [rooms]);

  const runSearch = useCallback(async (rawQuery: string, cat: string, roomId: string) => {
    abortRef.current?.abort();
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      setResults(null);
      setSource(null);
      setSearchError(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setSearchError(null);

    try {
      const params = new URLSearchParams({ q: trimmed });
      if (cat !== "all") params.set("category", cat);
      if (roomId !== "all") params.set("room_id", roomId);
      const response = await fetch(`/api/search?${params.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Search failed (${response.status})`);
      const data = (await response.json()) as SearchResponse;
      setResults(data.results);
      setSource(data.source);
    } catch (error) {
      if (controller.signal.aborted) return;
      setSearchError(error instanceof Error ? error.message : "Search failed.");
      setResults([]);
      setSource(null);
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }, []);

  // Debounced semantic search whenever query or filters change.
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      abortRef.current?.abort();
      setResults(null);
      setSource(null);
      setSearchError(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      void runSearch(query, category, roomFilter);
    }, 280);
    return () => clearTimeout(timer);
  }, [query, category, roomFilter, runSearch]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Support deep links like /?pin=<slug> from wiki detail pages.
  useEffect(() => {
    const pin = new URLSearchParams(window.location.search).get("pin");
    if (pin && pages.some((page) => page.slug === pin)) {
      setSelectedSlug(pin);
      setFocusNonce((value) => value + 1);
    }
  }, [pages]);

  const activeQuery = query.trim();
  const searchActive = activeQuery.length > 0;

  const filteredPages = useMemo<ExplorerPage[]>(() => {
    if (searchActive && results !== null) {
      return results;
    }
    return pages.filter((page) => {
      if (category !== "all" && page.category !== category) return false;
      if (roomFilter !== "all" && page.roomId !== roomFilter) return false;
      return true;
    });
  }, [pages, results, searchActive, category, roomFilter]);

  const highlightedSlugs = useMemo(
    () => (searchActive && results ? results.map((result) => result.slug) : []),
    [searchActive, results],
  );

  function focusPage(slug: string) {
    setSelectedSlug(slug);
    setFocusNonce((value) => value + 1);
    mapSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function handleSelectFromMap(slug: string | null) {
    setSelectedSlug(slug);
    if (slug) setFocusNonce((value) => value + 1);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSearch(query, category, roomFilter);
  }

  return (
    <div className="explorer">
      <section className="search-panel" aria-label="Semantic wiki search">
        <form className="search-form" onSubmit={handleSubmit} role="search">
          <span className="search-icon" aria-hidden="true">
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <circle cx="8.5" cy="8.5" r="5.2" />
              <path d="m12.5 12.5 4 4" />
            </svg>
          </span>
          <input
            className="search-input"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search the hub semantically — e.g. “how do I steam milk?”"
            aria-label="Search wiki pages"
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => setQuery("")}
              aria-label="Clear search"
            >
              ×
            </button>
          ) : null}
          <button type="submit" className="btn btn-primary btn-sm">
            {searching ? <span className="spinner" aria-hidden="true" /> : null}
            Search
          </button>
        </form>
        <div className="search-panel-foot">
          <span
            className={`source-badge${
              searching
                ? " is-searching"
                : source === "qdrant"
                  ? " is-qdrant"
                  : source === "sqlite-fallback"
                    ? " is-fallback"
                    : ""
            }`}
          >
            <span className="source-dot" aria-hidden="true" />
            {searching
              ? "Searching vectors…"
              : source === "qdrant"
                ? "Qdrant semantic search"
                : source === "sqlite-fallback"
                  ? "SQLite fallback search"
                  : "Semantic search ready"}
          </span>
          <span className="search-hint">
            Qdrant vectors + SQLite fallback · click a match to fly the 3D camera
          </span>
        </div>
      </section>

      {searchActive ? (
        <section className="search-results-panel" aria-live="polite">
          <div className="search-results-head">
            <div>
              <span className="meta-label">Search results</span>
              <h2>
                {searching
                  ? "Searching…"
                  : `${results?.length ?? 0} match${results?.length === 1 ? "" : "es"} for “${activeQuery}”`}
              </h2>
            </div>
            {source ? (
              <span className={`source-badge ${source === "qdrant" ? "is-qdrant" : "is-fallback"}`}>
                <span className="source-dot" aria-hidden="true" />
                {source === "qdrant" ? "Qdrant semantic search" : "SQLite fallback"}
              </span>
            ) : null}
          </div>

          {searchError ? (
            <p className="inline-error" role="alert">
              {searchError}
            </p>
          ) : null}

          {!searching && results && results.length === 0 && !searchError ? (
            <p className="empty-note">
              No guides matched that query. Try a room, tool, or activity name.
            </p>
          ) : null}

          <div className="search-results-grid">
            {results?.map((result) => {
              const room = result.roomId ? roomMap.get(result.roomId) : undefined;
              const outdoor = isOutdoorPage(result, room);
              return (
                <div
                  key={result.slug}
                  className={`search-result${selectedSlug === result.slug ? " is-selected" : ""}`}
                >
                  <button
                    type="button"
                    className="search-result-main"
                    onClick={() => focusPage(result.slug)}
                  >
                    <span className="search-result-title">{result.title}</span>
                    <span className="search-result-summary">{result.summary}</span>
                    <span className="search-result-meta">
                      <span className={`cat-badge ${categoryClass(result.category)}`}>
                        {categoryLabel(result.category)}
                      </span>
                      <span>{outdoor ? "Outdoor" : room?.name ?? "Hub"}</span>
                      {source === "qdrant" ? (
                        <span className="score-pill">match {result.score.toFixed(2)}</span>
                      ) : null}
                    </span>
                  </button>
                  <Link href={`/wiki/${result.slug}`} className="btn btn-quiet btn-sm">
                    Open
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="map-section" ref={mapSectionRef} aria-label="Interactive 3D hub map">
        <div className="section-head">
          <div>
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              Spatial hub
            </p>
            <h2>Explore the hub in 3D</h2>
          </div>
          <p className="section-copy">
            Translucent room volumes, outdoor courtyard, and floating wiki pins. Click a pin to
            preview a guide, filter by floor, or toggle an optional .glb 3D scan.
          </p>
        </div>
        <HubMap3D
          rooms={rooms}
          pages={pages}
          selectedSlug={selectedSlug}
          highlightedSlugs={highlightedSlugs}
          focusNonce={focusNonce}
          onSelectPage={handleSelectFromMap}
        />
      </section>

      <section className="directory-section" aria-label="Wiki directory">
        <div className="section-head">
          <div>
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              Wiki directory
            </p>
            <h2>
              {filteredPages.length} guide{filteredPages.length === 1 ? "" : "s"}
              {searchActive ? " from semantic search" : " in the hub"}
            </h2>
          </div>
          <p className="section-copy">
            Every guide carries a required role, house rules, and a map location — indoor room or
            outdoor GPS pin.
          </p>
        </div>

        <div className="filter-bar">
          <div className="pill-row" role="group" aria-label="Category filter">
            {CATEGORY_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`pill${category === option.value ? " is-active" : ""}`}
                onClick={() => setCategory(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <label className="room-filter">
            <span className="meta-label">Room</span>
            <select
              className="field-select"
              value={roomFilter}
              onChange={(event) => setRoomFilter(event.target.value)}
            >
              <option value="all">All rooms</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                  {room.zoneType === "outdoor" ? " · outdoor" : ""}
                </option>
              ))}
            </select>
          </label>
        </div>

        {filteredPages.length > 0 ? (
          <div className="wiki-grid">
            {filteredPages.map((page) => {
              const room = page.roomId ? roomMap.get(page.roomId) : undefined;
              const outdoor = isOutdoorPage(page, room);
              return (
                <article key={page.slug} className="wiki-card">
                  <div className="wiki-card-head">
                    <span className={`cat-badge ${categoryClass(page.category)}`}>
                      {categoryLabel(page.category)}
                    </span>
                    <span className={`role-badge ${roleClass(page.requiredRole)}`}>
                      {page.requiredRole}
                    </span>
                  </div>
                  <h3>
                    <Link href={`/wiki/${page.slug}`}>{page.title}</Link>
                  </h3>
                  <p className="wiki-card-summary">{page.summary || "No summary written yet."}</p>
                  <div className="wiki-card-meta">
                    <span className={`loc-badge${outdoor ? " is-outdoor" : ""}`}>
                      {outdoor ? "Outdoor" : room?.name ?? "Unassigned"}
                    </span>
                    <span>{page.rules.length} rules</span>
                    {page.highlights.length > 0 ? (
                      <span>{page.highlights.length} highlights</span>
                    ) : null}
                    <span>Updated {formatDate(page.updatedAt)}</span>
                    {typeof page.score === "number" ? (
                      <span className="score-pill">match {page.score.toFixed(2)}</span>
                    ) : null}
                  </div>
                  <div className="wiki-card-actions">
                    <Link href={`/wiki/${page.slug}`} className="btn btn-secondary btn-sm">
                      Open Guide
                    </Link>
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={() => focusPage(page.slug)}
                    >
                      Show on map
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <h3>{searchActive ? "No matching guides" : "No guides match these filters"}</h3>
            <p>
              {searchActive
                ? "Try a broader semantic query or clear the category and room filters."
                : "Clear a filter or create a new guide to populate the hub."}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
