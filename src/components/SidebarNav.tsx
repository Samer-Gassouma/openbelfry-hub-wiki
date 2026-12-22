"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronRight, DoorOpen, Home, MessageSquareText } from "lucide-react";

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
  "relative flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors";
const linkIdle = "text-foreground hover:bg-secondary";

const springTransition = { duration: 0.18, ease: "easeOut" as const };

export function SidebarNav({
  pages,
  rooms,
  onNavigate,
  layoutId = "sidebar-active-pill",
}: SidebarNavProps) {
  const pathname = usePathname();
  const wikiPages = useMemo(
    () => pages.filter((page) => page.entryType === "wiki"),
    [pages],
  );
  const groups = useMemo(() => groupPagesByCategory(wikiPages), [wikiPages]);
  const feedCount = useMemo(
    () =>
      pages.filter(
        (page) => page.entryType === "blog" || page.entryType === "thread",
      ).length,
    [pages],
  );
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const feedActive = pathname === "/feed" || pathname.startsWith("/feed/");

  function toggleGroup(key: string) {
    setCollapsed((previous) => ({ ...previous, [key]: !previous[key] }));
  }

  function activePill() {
    return (
      <motion.span
        layoutId={layoutId}
        className="absolute inset-0 rounded-md bg-brand/10"
        transition={springTransition}
        aria-hidden="true"
      />
    );
  }

  return (
    <nav aria-label="Wiki navigation" className="flex h-full flex-col">
      <ScrollArea className="h-full">
        <div className="space-y-6 px-3 py-4">
          <div className="space-y-0.5">
            <Link
              href="/"
              onClick={onNavigate}
              className={cn(linkBase, pathname === "/" ? "text-brand" : linkIdle)}
              aria-current={pathname === "/" ? "page" : undefined}
            >
              {pathname === "/" ? activePill() : null}
              <Home className="relative z-10 size-4 shrink-0" />
              <span className="relative z-10">Main Page</span>
            </Link>
            <Link
              href="/rooms"
              onClick={onNavigate}
              className={cn(
                linkBase,
                pathname === "/rooms" || pathname.startsWith("/rooms/")
                  ? "text-brand"
                  : linkIdle,
              )}
              aria-current={
                pathname === "/rooms" || pathname.startsWith("/rooms/")
                  ? "page"
                  : undefined
              }
            >
              {pathname === "/rooms" || pathname.startsWith("/rooms/")
                ? activePill()
                : null}
              <DoorOpen className="relative z-10 size-4 shrink-0" />
              <span className="relative z-10">Spaces</span>
              <span className="relative z-10 ml-auto text-xs font-normal text-muted-foreground">
                {rooms.length}
              </span>
            </Link>
            <Link
              href="/feed"
              onClick={onNavigate}
              className={cn(linkBase, feedActive ? "text-brand" : linkIdle)}
              aria-current={feedActive ? "page" : undefined}
            >
              {feedActive ? activePill() : null}
              <MessageSquareText className="relative z-10 size-4 shrink-0" />
              <span className="relative z-10">Blogs &amp; Threads</span>
              {feedCount > 0 ? (
                <span className="relative z-10 ml-auto text-xs font-normal text-muted-foreground">
                  {feedCount}
                </span>
              ) : null}
            </Link>
          </div>

          {groups.map((group) => {
            const isCollapsed = Boolean(collapsed[group.key]);
            return (
              <section key={group.key} aria-label={group.label}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={!isCollapsed}
                  className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase transition-colors hover:text-foreground"
                >
                  <motion.span
                    className="inline-flex shrink-0"
                    animate={{ rotate: isCollapsed ? 0 : 90 }}
                    transition={{ duration: 0.16, ease: "easeOut" }}
                    aria-hidden="true"
                  >
                    <ChevronRight className="size-3.5" />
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
                            pathname === href || pathname.startsWith(`${href}/`);
                          return (
                            <li key={page.id}>
                              <Link
                                href={href}
                                onClick={onNavigate}
                                aria-current={active ? "page" : undefined}
                                className={cn(
                                  "relative block rounded-md px-2.5 py-1.5 pl-5 text-sm leading-snug transition-colors",
                                  active
                                    ? "font-medium text-brand"
                                    : linkIdle,
                                )}
                              >
                                {active ? activePill() : null}
                                <span className="relative z-10">{page.title}</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </section>
            );
          })}
        </div>
      </ScrollArea>
    </nav>
  );
}
