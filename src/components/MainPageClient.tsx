"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { ArrowRight, Compass, Link2, MapPin, MessagesSquare } from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import {
  categoryLabel,
  formatDate,
  groupPagesByCategory,
  roomNameForPage,
} from "@/lib/hub-constants";

import { Badge } from "./ui/badge";

interface MainPageClientProps {
  rooms: Room[];
  pages: WikiPage[];
}

interface QuickLink {
  title: string;
  slug: string;
  note: string;
}

const COMING_LINKS: QuickLink[] = [
  {
    title: "Welcome to Valley of the Commons",
    slug: "welcome-to-valley-of-the-commons",
    note: "What the valley is and the nine weekly worlds.",
  },
  {
    title: "Visiting & Preparing for the Valley",
    slug: "visiting-and-getting-here",
    note: "Travel, arrival orientation, and what to expect.",
  },
  {
    title: "Belfry Accounts & House Culture",
    slug: "belfry-accounts-and-roles",
    note: "Roles, commoning etiquette, and how to take part.",
  },
];

const HERE_LINKS: QuickLink[] = [
  {
    title: "Community Kitchen & Coffee Bar",
    slug: "espresso-machine-coffee-bar",
    note: "Espresso bar, shared cooking, and kitchen upkeep.",
  },
  {
    title: "Quiet Coworking & Call Booths",
    slug: "quiet-coworking-call-booths",
    note: "Focus hours, monitor desks, and booking booths.",
  },
  {
    title: "Hardware Workshop",
    slug: "workshops-hardware-and-tools",
    note: "Soldering, fume extraction, 3D printers, and tools.",
  },
  {
    title: "Main Hall",
    slug: "main-hall-and-gatherings",
    note: "Weekly sessions, lightning talks, and AV setup.",
  },
  {
    title: "Alpine Trails & Courtyard",
    slug: "alpine-trails-rivers-and-outdoor-life",
    note: "Trails, rivers, forest walks, and quiet hours.",
  },
];

function QuickStartCard({
  heading,
  intro,
  links,
  icon: Icon,
  accent,
}: {
  heading: string;
  intro: string;
  links: QuickLink[];
  icon: typeof Compass;
  accent: "sage" | "glow";
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: "easeOut" }}
      className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-sm"
      aria-label={heading}
    >
      <div className="flex items-start gap-3">
        <span
          className={
            accent === "sage"
              ? "flex size-9 shrink-0 items-center justify-center rounded-lg bg-sage/15 text-primary"
              : "flex size-9 shrink-0 items-center justify-center rounded-lg bg-glow/20 text-terracotta"
          }
        >
          <Icon className="size-4.5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="font-serif-display text-lg leading-snug">{heading}</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {intro}
          </p>
        </div>
      </div>

      <ul className="mt-4 space-y-1.5">
        {links.map((link) => (
          <li key={link.slug}>
            <Link
              href={`/wiki/${link.slug}`}
              className="group flex items-start gap-2 rounded-lg border border-transparent px-2.5 py-2 transition-colors hover:border-border hover:bg-secondary/50"
            >
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-primary">
                <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-heading group-hover:text-primary">
                  {link.title}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {link.note}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </motion.section>
  );
}

export function MainPageClient({ rooms, pages }: MainPageClientProps) {
  const posts = pages.filter((page) => page.entryType !== "thread");
  const groups = groupPagesByCategory(posts);

  const subPostCountByParent = new Map<string, number>();
  for (const page of pages) {
    if (page.entryType !== "thread" || !page.parentSlug) continue;
    subPostCountByParent.set(
      page.parentSlug,
      (subPostCountByParent.get(page.parentSlug) ?? 0) + 1,
    );
  }

  const relatedCountBySlug = new Map<string, number>();
  for (const page of pages) {
    relatedCountBySlug.set(
      page.slug,
      page.relatedSlugs.filter((slug) => slug !== page.slug).length,
    );
  }

  const recent = [...pages].sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  );

  return (
    <div className="mx-auto max-w-[960px]">
      <header className="border-b border-border pb-7">
        <h1 className="font-serif-display text-4xl leading-tight">
          Valley of the Commons Wiki
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
          The shared community wiki for Commons Hub, Austria (4 July – 5 September
          2027). Read it if you are thinking of coming, or if you are already here
          and want to know how the rooms, tools, and house rules work.
        </p>
      </header>

      <section
        aria-label="Quick start"
        className="mt-7 grid gap-4 md:grid-cols-2"
      >
        <QuickStartCard
          heading="Thinking of coming?"
          intro="Start with these three posts before you plan your trip."
          links={COMING_LINKS}
          icon={Compass}
          accent="sage"
        />
        <QuickStartCard
          heading="Already at Commons Hub?"
          intro="The practical guides for everyday life around the building."
          links={HERE_LINKS}
          icon={MapPin}
          accent="glow"
        />
      </section>

      <section className="mt-12" aria-labelledby="directory-heading">
        <h2
          id="directory-heading"
          className="font-serif-display text-2xl"
        >
          Posts Directory
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Every published post, grouped by category.
        </p>

        {groups.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            No posts have been published yet.
          </p>
        ) : (
          <div className="mt-5 space-y-8">
            {groups.map((group) => (
              <section
                key={group.key}
                id={`category-${group.key}`}
                className="scroll-mt-20"
              >
                <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  <span>{group.label}</span>
                  <span className="text-[11px] font-normal normal-case">
                    {group.pages.length}
                  </span>
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {group.pages.map((page) => {
                    const subCount = subPostCountByParent.get(page.slug) ?? 0;
                    const relatedCount = relatedCountBySlug.get(page.slug) ?? 0;
                    return (
                      <Link
                        key={page.id}
                        href={`/wiki/${page.slug}`}
                        className="group flex flex-col rounded-xl border border-border bg-card p-4 shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium leading-snug text-heading transition-colors group-hover:text-primary">
                            {page.title}
                          </span>
                          <ArrowRight
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                            aria-hidden="true"
                          />
                        </div>
                        <p className="mt-1.5 line-clamp-2 flex-1 text-sm leading-relaxed text-muted-foreground">
                          {page.summary || "No summary yet."}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          {subCount > 0 ? (
                            <Badge
                              variant="secondary"
                              className="gap-1 text-[11px] font-normal"
                              title={`${subCount} sub-post${subCount === 1 ? "" : "s"}`}
                            >
                              <MessagesSquare className="size-3" aria-hidden="true" />
                              {subCount} sub-post{subCount === 1 ? "" : "s"}
                            </Badge>
                          ) : null}
                          {relatedCount > 0 ? (
                            <Badge
                              variant="outline"
                              className="gap-1 text-[11px] font-normal"
                              title={`${relatedCount} related link${relatedCount === 1 ? "" : "s"}`}
                            >
                              <Link2 className="size-3" aria-hidden="true" />
                              {relatedCount} related
                            </Badge>
                          ) : null}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>

      <section className="mt-12" aria-labelledby="recent-heading">
        <h2 id="recent-heading" className="font-serif-display text-2xl">
          Recently updated Posts &amp; Sub-posts
        </h2>
        <div className="mt-4 overflow-hidden rounded-xl border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-sidebar text-left text-xs tracking-wide text-muted-foreground uppercase">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 font-medium">Title</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Category</th>
                  <th className="px-4 py-2.5 font-medium">Space</th>
                  <th className="px-4 py-2.5 font-medium">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recent.map((page) => (
                  <tr
                    key={page.id}
                    className="transition-colors duration-150 hover:bg-secondary/40"
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/wiki/${page.slug}`}
                        className="font-medium text-heading hover:text-primary hover:underline"
                      >
                        {page.title}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <Badge
                        variant={page.entryType === "thread" ? "outline" : "secondary"}
                        className="text-[11px]"
                      >
                        {page.entryType === "thread" ? "Sub-post" : "Post"}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                      {categoryLabel(page.category)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                      {roomNameForPage(page, rooms)}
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
    </div>
  );
}
