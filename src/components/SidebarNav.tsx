"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronRight, DoorOpen, Home, MessagesSquare } from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { groupPagesByCategory } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { ScrollArea } from "./ui/scroll-area";

interface SidebarNavProps {
  pages: WikiPage[];
  rooms: Room[];
  onNavigate?: () => void;
  layoutId?: string;
}

const linkBase =
  "relative flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors";
const linkIdle = "text-sidebar-foreground/85 hover:bg-sidebar-accent";

const springTransition = { duration: 0.18, ease: "easeOut" as const };

export function SidebarNav({
  pages,
  rooms,
  onNavigate,
  layoutId = "sidebar-active-pill",
}: SidebarNavProps) {
  const pathname = usePathname();

  // Unified model: every entry that is not a sub-post (thread) is a Post.
  const posts = useMemo(
    () => pages.filter((page) => page.entryType !== "thread"),
    [pages],
  );
  const groups = useMemo(() => groupPagesByCategory(posts), [posts]);

  // Sub-post counts per parent slug (only published sub-posts count).
  const subPostCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of pages) {
      if (page.entryType !== "thread" || !page.parentSlug) continue;
      counts.set(page.parentSlug, (counts.get(page.parentSlug) ?? 0) + 1);
    }
    return counts;
  }, [pages]);

  const [treeOpen, setTreeOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  function toggleGroup(key: string) {
    setCollapsed((previous) => ({ ...previous, [key]: !previous[key] }));
  }

  function activePill() {
    return (
      <motion.span
        layoutId={layoutId}
        className="absolute inset-0 rounded-lg bg-primary/10"
        transition={springTransition}
        aria-hidden="true"
      />
    );
  }

  const roomsActive = pathname === "/rooms" || pathname.startsWith("/rooms/");

  return (
    <nav aria-label="Wiki navigation" className="flex h-full flex-col">
      <ScrollArea className="h-full">
        <div className="space-y-5 px-3 py-4">
          <div className="space-y-0.5">
            <Link
              href="/"
              onClick={onNavigate}
              className={cn(linkBase, pathname === "/" ? "text-primary" : linkIdle)}
              aria-current={pathname === "/" ? "page" : undefined}
            >
              {pathname === "/" ? activePill() : null}
              <Home className="relative z-10 size-4 shrink-0" />
              <span className="relative z-10 font-medium">Home</span>
            </Link>
            <Link
              href="/rooms"
              onClick={onNavigate}
              className={cn(linkBase, roomsActive ? "text-primary" : linkIdle)}
              aria-current={roomsActive ? "page" : undefined}
            >
              {roomsActive ? activePill() : null}
              <DoorOpen className="relative z-10 size-4 shrink-0" />
              <span className="relative z-10">Spaces</span>
              <span className="relative z-10 ml-auto text-xs font-normal text-muted-foreground">
                {rooms.length}
              </span>
            </Link>
          </div>

          <section aria-label="Posts">
            <button
              type="button"
              onClick={() => setTreeOpen((open) => !open)}
              aria-expanded={treeOpen}
              className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase transition-colors hover:text-heading"
            >
              <motion.span
                className="inline-flex shrink-0"
                animate={{ rotate: treeOpen ? 90 : 0 }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                aria-hidden="true"
              >
                <ChevronRight className="size-3.5" />
              </motion.span>
              <span>Posts</span>
              <span className="ml-auto text-[11px] font-normal normal-case">
                {posts.length}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {treeOpen ? (
                <motion.div
                  key="posts-tree"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <div className="mt-2 space-y-4">
                    {groups.length === 0 ? (
                      <p className="px-2 text-xs text-muted-foreground">
                        No posts yet.
                      </p>
                    ) : null}
                    {groups.map((group) => {
                      const isCollapsed = Boolean(collapsed[group.key]);
                      return (
                        <div key={group.key} aria-label={group.label}>
                          <button
                            type="button"
                            onClick={() => toggleGroup(group.key)}
                            aria-expanded={!isCollapsed}
                            className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold tracking-wide text-muted-foreground/90 uppercase transition-colors hover:text-heading"
                          >
                            <motion.span
                              className="inline-flex shrink-0"
                              animate={{ rotate: isCollapsed ? 0 : 90 }}
                              transition={{ duration: 0.16, ease: "easeOut" }}
                              aria-hidden="true"
                            >
                              <ChevronRight className="size-3" />
                            </motion.span>
                            <span>{group.label}</span>
                            <span className="ml-auto text-[11px] font-normal normal-case">
                              {group.pages.length}
                            </span>
                          </button>

                          <AnimatePresence initial={false}>
                            {!isCollapsed ? (
                              <motion.div
                                key="content"
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: "auto", opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.2, ease: "easeOut" }}
                                className="overflow-hidden"
                              >
                                <ul className="mt-1 space-y-0.5">
                                  {group.pages.map((page) => {
                                    const href = `/wiki/${page.slug}`;
                                    const active =
                                      pathname === href ||
                                      pathname.startsWith(`${href}/`);
                                    const subCount = subPostCounts.get(page.slug) ?? 0;
                                    return (
                                      <li key={page.id}>
                                        <Link
                                          href={href}
                                          onClick={onNavigate}
                                          aria-current={active ? "page" : undefined}
                                          className={cn(
                                            "relative flex items-center gap-2 rounded-lg px-2.5 py-1.5 pl-5 text-sm leading-snug transition-colors",
                                            active
                                              ? "font-medium text-primary"
                                              : linkIdle,
                                          )}
                                        >
                                          {active ? activePill() : null}
                                          <span className="relative z-10 min-w-0 flex-1 truncate">
                                            {page.title}
                                          </span>
                                          {subCount > 0 ? (
                                            <span
                                              className="relative z-10 inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-card/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                                              title={`${subCount} sub-post${subCount === 1 ? "" : "s"}`}
                                              aria-label={`${subCount} sub-post${subCount === 1 ? "" : "s"}`}
                                            >
                                              <MessagesSquare
                                                className="size-2.5"
                                                aria-hidden="true"
                                              />
                                              {subCount}
                                            </span>
                                          ) : null}
                                        </Link>
                                      </li>
                                    );
                                  })}
                                </ul>
                              </motion.div>
                            ) : null}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </section>
        </div>
      </ScrollArea>
    </nav>
  );
}
