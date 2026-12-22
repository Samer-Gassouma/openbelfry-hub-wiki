"use client";

import Link from "next/link";

import type { Room, WikiPage } from "@/lib/db";
import {
  accessLabel,
  formatDate,
  groupPagesByCategory,
  roomNameForPage,
} from "@/lib/hub-constants";

import { Badge } from "./ui/badge";

interface MainPageClientProps {
  rooms: Room[];
  pages: WikiPage[];
}

export function MainPageClient({ rooms, pages }: MainPageClientProps) {
  const wikiPages = pages.filter((page) => page.entryType === "wiki");
  const groups = groupPagesByCategory(wikiPages);
  const recent = [...wikiPages].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  );
  const recentFeed = pages
    .filter((page) => page.entryType === "blog" || page.entryType === "thread")
    .sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
    )
    .slice(0, 3);

  return (
    <div className="mx-auto max-w-3xl">
      <header className="border-b border-border pb-6">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          Hack the Hub Wiki
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          Welcome to the community wiki for Hack the Hub. Use it to find spaces,
          equipment, activities, and house rules, and to share what you learn with
          the next person who walks through the door.
        </p>
      </header>

      <section className="mt-8" aria-labelledby="directory-heading">
        <h2
          id="directory-heading"
          className="text-xl font-semibold tracking-tight text-foreground"
        >
          Directory
        </h2>

        {groups.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No pages have been published yet.
          </p>
        ) : (
          <div className="mt-4 space-y-8">
            {groups.map((group) => (
              <section
                key={group.key}
                id={`category-${group.key}`}
                className="scroll-mt-20"
              >
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {group.label}
                </h3>
                <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
                  {group.pages.map((page) => (
                    <Link
                      key={page.id}
                      href={`/wiki/${page.slug}`}
                      className="group block bg-card p-4 transition-colors duration-150 hover:bg-muted/60"
                    >
                      <div className="text-sm font-medium text-foreground transition-colors group-hover:text-brand">
                        {page.title}
                      </div>
                      <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                        {page.summary || "No summary yet."}
                      </p>
                    </Link>
                  ))}
                  {group.pages.length % 2 === 1 ? (
                    <div
                      className="hidden bg-card sm:block"
                      aria-hidden="true"
                    />
                  ) : null}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>

      <section className="mt-10" aria-labelledby="recent-heading">
        <h2
          id="recent-heading"
          className="text-xl font-semibold tracking-tight text-foreground"
        >
          Recently updated
        </h2>
        <div className="mt-4 overflow-hidden rounded-lg border border-border">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[var(--sidebar)] text-left text-xs tracking-wide text-muted-foreground uppercase">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 font-medium">Page</th>
                  <th className="px-4 py-2.5 font-medium">Space</th>
                  <th className="px-4 py-2.5 font-medium">Access</th>
                  <th className="px-4 py-2.5 font-medium">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recent.map((page) => (
                  <tr
                    key={page.id}
                    className="transition-colors duration-150 hover:bg-muted/50"
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/wiki/${page.slug}`}
                        className="font-medium text-brand hover:underline"
                      >
                        {page.title}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                      {roomNameForPage(page, rooms)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                      {accessLabel(page.requiredRole)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                      {formatDate(page.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {recentFeed.length > 0 ? (
        <section className="mt-10" aria-labelledby="feed-heading">
          <div className="flex items-center justify-between gap-2">
            <h2
              id="feed-heading"
              className="text-xl font-semibold tracking-tight text-foreground"
            >
              Recent Blogs &amp; Threads
            </h2>
            <Link
              href="/feed"
              className="text-sm font-medium text-brand hover:underline"
            >
              View all
            </Link>
          </div>
          <ul className="mt-4 divide-y divide-border overflow-hidden rounded-lg border border-border">
            {recentFeed.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-card px-4 py-3 text-sm transition-colors duration-150 hover:bg-muted/50"
              >
                <Badge
                  variant={entry.entryType === "blog" ? "secondary" : "outline"}
                  className="text-[11px]"
                >
                  {entry.entryType === "blog" ? "Blog" : "Thread"}
                </Badge>
                <Link
                  href={`/wiki/${entry.slug}`}
                  className="min-w-0 flex-1 truncate font-medium text-brand hover:underline"
                >
                  {entry.title}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {formatDate(entry.updatedAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
