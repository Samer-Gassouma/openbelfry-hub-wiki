"use client";

import { motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import { Loader2, Search } from "lucide-react";

import type { Room } from "@/lib/db";
import {
  categoryLabel,
  type SearchResponse,
  type SearchResultItem,
} from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { Badge } from "./ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

interface SearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rooms: Room[];
}

export function SearchModal({ open, onOpenChange, rooms }: SearchModalProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const roomNames = useMemo(
    () => new Map(rooms.map((room) => [room.id, room.name])),
    [rooms],
  );

  function closeAndReset() {
    setQuery("");
    setResults([]);
    setSearched(false);
    setError(null);
    setLoading(false);
    setActiveIndex(0);
    onOpenChange(false);
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      closeAndReset();
      return;
    }
    onOpenChange(true);
  }

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearched(false);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setResults([]);
    setSearched(false);
    setActiveIndex(0);
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!response.ok) {
          throw new Error(`Search failed (${response.status}).`);
        }
        const data = (await response.json()) as SearchResponse;
        setResults(data.results.slice(0, 10));
        setActiveIndex(0);
        setSearched(true);
      } catch (caught) {
        if ((caught as Error).name === "AbortError") return;
        setResults([]);
        setSearched(true);
        setError("Search is unavailable right now. Try again in a moment.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query]);

  function goTo(result: SearchResultItem) {
    closeAndReset();
    router.push(`/wiki/${result.slug}`);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (results.length > 0) {
        setActiveIndex((index) => (index + 1) % results.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length > 0) {
        setActiveIndex((index) => (index - 1 + results.length) % results.length);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const item = results[activeIndex];
      if (item) goTo(item);
    }
  }

  function spaceNameFor(result: SearchResultItem): string {
    if (result.roomId) {
      return roomNames.get(result.roomId) ?? "Hub space";
    }
    return result.locationMode === "outdoor" ? "Outdoor" : "Hub";
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[10dvh] max-h-[80dvh] w-[calc(100vw-1.5rem)] max-w-[calc(100vw-1.5rem)] translate-y-0 gap-0 overflow-hidden p-0 sm:top-[12vh] sm:w-full sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Search posts</DialogTitle>
        <DialogDescription className="sr-only">
          Search Valley of the Commons guides, spaces, equipment, activities, and house rules.
        </DialogDescription>

        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search posts..."
            aria-label="Search posts"
            className="h-12 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
          {loading ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
          ) : null}
        </div>

        <div className="max-h-[55dvh] min-w-0 overflow-x-hidden overflow-y-auto p-2 sm:max-h-[60vh]">
          {!query.trim() ? (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">
              Search posts, sub-posts, spaces, equipment, activities, and house rules.
            </div>
          ) : error ? (
            <div className="px-3 py-8 text-center text-sm text-destructive" role="alert">
              {error}
            </div>
          ) : loading && results.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">
              Searching…
            </div>
          ) : searched && results.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-muted-foreground">
              No posts match “{query.trim()}”.
            </div>
          ) : (
            <motion.ul
              initial={{ opacity: 0, y: 4, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              role="listbox"
              aria-label="Search results"
              className="space-y-0.5"
            >
              {results.map((result, index) => {
                const active = index === activeIndex;
                return (
                  <motion.li
                    key={result.id}
                    role="option"
                    aria-selected={active}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.16,
                      ease: "easeOut",
                      delay: Math.min(index * 0.02, 0.12),
                    }}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => goTo(result)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-md px-3 py-2 text-left transition-colors",
                        active ? "bg-secondary" : "hover:bg-secondary/60",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-foreground">
                          {result.title}
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                          {result.summary || "No summary yet."}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="text-[10px]">
                            {categoryLabel(result.category)}
                          </Badge>
                          <span className="text-[11px] text-muted-foreground">
                            {spaceNameFor(result)}
                          </span>
                        </div>
                      </div>
                    </button>
                  </motion.li>
                );
              })}
            </motion.ul>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-border bg-sidebar px-3 py-2 text-[11px] text-muted-foreground">
          <span>
            <kbd className="rounded border border-border bg-background px-1">↑</kbd>{" "}
            <kbd className="rounded border border-border bg-background px-1">↓</kbd> to
            navigate
          </span>
          <span>
            <kbd className="rounded border border-border bg-background px-1">↵</kbd> to open
          </span>
          <span>
            <kbd className="rounded border border-border bg-background px-1">Esc</kbd> to close
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
