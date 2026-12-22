"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, DoorOpen, Home } from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { groupPagesByCategory } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { ScrollArea } from "./ui/scroll-area";

interface SidebarNavProps {
  pages: WikiPage[];
  rooms: Room[];
  onNavigate?: () => void;
}

const linkBase =
  "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors";
const linkActive = "bg-blue-50 font-medium text-blue-700";
const linkIdle = "text-foreground hover:bg-[#eef0f2]";

export function SidebarNav({ pages, rooms, onNavigate }: SidebarNavProps) {
  const pathname = usePathname();
  const groups = useMemo(() => groupPagesByCategory(pages), [pages]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  function toggleGroup(key: string) {
    setCollapsed((previous) => ({ ...previous, [key]: !previous[key] }));
  }

  return (
    <nav aria-label="Wiki navigation" className="flex h-full flex-col">
      <ScrollArea className="h-full">
        <div className="space-y-6 px-3 py-4">
          <div className="space-y-0.5">
            <Link
              href="/"
              onClick={onNavigate}
              className={cn(linkBase, pathname === "/" ? linkActive : linkIdle)}
            >
              <Home className="size-4 shrink-0" />
              <span>Main Page</span>
            </Link>
            <Link
              href="/rooms"
              onClick={onNavigate}
              className={cn(
                linkBase,
                pathname === "/rooms" || pathname.startsWith("/rooms/")
                  ? linkActive
                  : linkIdle,
              )}
            >
              <DoorOpen className="size-4 shrink-0" />
              <span>Spaces</span>
              <span className="ml-auto text-xs font-normal text-muted-foreground">
                {rooms.length}
              </span>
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
                  {isCollapsed ? (
                    <ChevronRight className="size-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="size-3.5 shrink-0" />
                  )}
                  <span>{group.label}</span>
                  <span className="ml-auto text-[11px] font-normal normal-case">
                    {group.pages.length}
                  </span>
                </button>

                {!isCollapsed ? (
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
                              "block rounded-md px-2.5 py-1.5 pl-5 text-sm leading-snug transition-colors",
                              active ? linkActive : linkIdle,
                            )}
                          >
                            {page.title}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      </ScrollArea>
    </nav>
  );
}
