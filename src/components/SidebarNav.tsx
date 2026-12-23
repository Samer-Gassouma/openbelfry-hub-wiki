"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  CalendarRange,
  ChevronRight,
  DoorOpen,
  Home,
  MessagesSquare,
  Package,
  Tags,
  Users,
} from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { groupPagesByCategory } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { useHubSession } from "./useHubSession";

interface SidebarNavProps {
  pages: WikiPage[];
  rooms: Room[];
  onNavigate?: () => void;
  layoutId?: string;
}

const linkBase =
  "relative flex min-h-[44px] w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm no-underline transition-colors lg:min-h-[34px] lg:py-1.5";
const linkIdle = "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

const countPill =
  "relative z-10 inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-card/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground";

const springTransition = { duration: 0.18, ease: "easeOut" as const };

interface SidebarCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
}

export function SidebarNav({
  pages,
  rooms,
  onNavigate,
  layoutId = "sidebar-active-pill",
}: SidebarNavProps) {
  const pathname = usePathname();
  const { session } = useHubSession();
  const canManageUsers = Boolean(
    session?.authenticated && (session.canManageUsers || session.role === "admin"),
  );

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
  const [categories, setCategories] = useState<SidebarCategory[]>([]);
  const [categoriesOpen, setCategoriesOpen] = useState(true);
  const [categoriesLoading, setCategoriesLoading] = useState(true);

  // Top-level post counts per curated category (categoryId or legacy string).
  const categoryPostCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const category of categories) {
      const slug = category.slug.trim().toLowerCase();
      const name = category.name.trim().toLowerCase();
      let count = 0;
      for (const page of posts) {
        if (page.categoryId && page.categoryId === category.id) {
          count += 1;
          continue;
        }
        const legacy = (page.category ?? "").trim().toLowerCase();
        if (legacy && (legacy === slug || legacy === name)) count += 1;
      }
      counts.set(category.id, count);
    }
    return counts;
  }, [categories, posts]);

  useEffect(() => {
    let cancelled = false;

    async function loadCategories() {
      try {
        const response = await fetch("/api/categories", {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) return;
        const data = (await response.json().catch(() => null)) as
          | { categories?: SidebarCategory[] }
          | null;
        if (!cancelled && Array.isArray(data?.categories)) {
          setCategories(data.categories);
        }
      } catch {
        // Leave the existing categories list in place when the request fails.
      } finally {
        if (!cancelled) setCategoriesLoading(false);
      }
    }

    void loadCategories();

    function handleTaxonomyChanged() {
      void loadCategories();
    }

    window.addEventListener("hub-taxonomy-changed", handleTaxonomyChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("hub-taxonomy-changed", handleTaxonomyChanged);
    };
  }, []);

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
  const inventoryActive =
    pathname === "/inventory" || pathname.startsWith("/inventory/");
  const timelineActive =
    pathname === "/timeline" || pathname.startsWith("/timeline/");
  const adminActive =
    pathname === "/admin" || pathname.startsWith("/admin/");

  return (
    <nav aria-label="Wiki navigation" className="flex h-full min-w-0 flex-col overflow-x-hidden">
      <div className="h-full w-full min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain">
        <div className="min-w-0 space-y-5 px-3 pt-4 pb-8">
          <div className="space-y-0.5">
            <Link
              href="/"
              onClick={onNavigate}
              className={cn(linkBase, pathname === "/" ? "font-medium text-primary" : linkIdle)}
              aria-current={pathname === "/" ? "page" : undefined}
            >
              {pathname === "/" ? activePill() : null}
              <span className="relative z-10 flex min-w-0 flex-1 items-center gap-2 truncate">
                <Home className="size-4 shrink-0" />
                <span className="truncate">Home</span>
              </span>
            </Link>
            <Link
              href="/rooms"
              onClick={onNavigate}
              className={cn(linkBase, roomsActive ? "font-medium text-primary" : linkIdle)}
              aria-current={roomsActive ? "page" : undefined}
            >
              {roomsActive ? activePill() : null}
              <span className="relative z-10 flex min-w-0 flex-1 items-center gap-2 truncate">
                <DoorOpen className="size-4 shrink-0" />
                <span className="truncate">Spaces</span>
              </span>
              <span className={cn(countPill, "tabular-nums")}>
                {rooms.length}
              </span>
            </Link>
            <Link
              href="/inventory"
              onClick={onNavigate}
              className={cn(linkBase, inventoryActive ? "font-medium text-primary" : linkIdle)}
              aria-current={inventoryActive ? "page" : undefined}
            >
              {inventoryActive ? activePill() : null}
              <span className="relative z-10 flex min-w-0 flex-1 items-center gap-2 truncate">
                <Package className="size-4 shrink-0" />
                <span className="truncate">Inventory</span>
              </span>
            </Link>
            <Link
              href="/timeline"
              onClick={onNavigate}
              className={cn(linkBase, timelineActive ? "font-medium text-primary" : linkIdle)}
              aria-current={timelineActive ? "page" : undefined}
            >
              {timelineActive ? activePill() : null}
              <span className="relative z-10 flex min-w-0 flex-1 items-center gap-2 truncate">
                <CalendarRange className="size-4 shrink-0" />
                <span className="truncate">Timeline</span>
              </span>
            </Link>
            {canManageUsers ? (
              <Link
                href="/admin/users"
                onClick={onNavigate}
                className={cn(
                  linkBase,
                  adminActive
                    ? "font-medium text-primary"
                    : "text-primary/90 hover:bg-primary/10",
                )}
                aria-current={adminActive ? "page" : undefined}
              >
                {adminActive ? activePill() : null}
                <span className="relative z-10 flex min-w-0 flex-1 items-center gap-2 truncate">
                  <Users className="size-4 shrink-0" />
                  <span className="truncate">Admin · Users</span>
                </span>
              </Link>
            ) : null}
          </div>

          <section aria-label="Categories">
            <button
              type="button"
              onClick={() => setCategoriesOpen((open) => !open)}
              aria-expanded={categoriesOpen}
              className="flex min-h-[44px] w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase transition-colors hover:text-heading lg:min-h-[30px]"
            >
              <motion.span
                className="inline-flex shrink-0"
                animate={{ rotate: categoriesOpen ? 90 : 0 }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                aria-hidden="true"
              >
                <ChevronRight className="size-3.5" />
              </motion.span>
              <Tags className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Categories</span>
              <span className="ml-auto text-[11px] font-normal normal-case tabular-nums">
                {categoriesLoading ? "…" : categories.length}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {categoriesOpen ? (
                <motion.div
                  key="categories-list"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <div className="mt-2 space-y-0.5">
                    {categoriesLoading ? (
                      <div
                        className="space-y-1.5 px-2 py-1"
                        aria-hidden="true"
                      >
                        <div className="h-4 animate-pulse rounded bg-sidebar-accent" />
                        <div className="h-4 w-3/4 animate-pulse rounded bg-sidebar-accent" />
                        <div className="h-4 w-2/3 animate-pulse rounded bg-sidebar-accent" />
                      </div>
                    ) : categories.length === 0 ? (
                      <p className="px-2 text-xs text-muted-foreground">
                        No categories yet.
                      </p>
                    ) : (
                      categories.map((category) => {
                        const slug = category.slug;
                        const href = `/categories/${encodeURIComponent(slug)}`;
                        const active =
                          pathname === href ||
                          pathname === `/categories/${slug}` ||
                          pathname === `/categories/${encodeURIComponent(slug.toLowerCase())}`;
                        const count = categoryPostCounts.get(category.id) ?? 0;
                        return (
                          <Link
                            key={category.id}
                            href={href}
                            onClick={onNavigate}
                            title={category.description || category.name}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              linkBase,
                              active ? "font-medium text-primary" : linkIdle,
                            )}
                          >
                            {active ? activePill() : null}
                            <span className="relative z-10 flex min-w-0 flex-1 items-start gap-2">
                              <span
                                className="mt-1.5 size-2 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: category.color || "var(--sage)",
                                }}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1 truncate leading-snug">
                                {category.name}
                              </span>
                            </span>
                            <span
                              className={cn(countPill, "tabular-nums")}
                              aria-label={`${count} post${count === 1 ? "" : "s"}`}
                            >
                              {count}
                            </span>
                          </Link>
                        );
                      })
                    )}
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </section>

          <section aria-label="Posts">
            <button
              type="button"
              onClick={() => setTreeOpen((open) => !open)}
              aria-expanded={treeOpen}
              className="flex min-h-[44px] w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase transition-colors hover:text-heading lg:min-h-[30px]"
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
                            className="flex min-h-[40px] w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold tracking-wide text-muted-foreground/90 uppercase transition-colors hover:text-heading lg:min-h-[28px]"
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
                                            linkBase,
                                            "pl-5 leading-snug",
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
                                              className={countPill}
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
      </div>
    </nav>
  );
}
