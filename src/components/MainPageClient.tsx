"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  Compass,
  DoorOpen,
  Link2,
  MapPin,
  MessagesSquare,
  Plus,
} from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import {
  categoryLabel,
  formatDate,
  groupPagesByCategory,
  roomNameForPage,
} from "@/lib/hub-constants";

import { MemberViewOnlyBanner } from "./MemberViewOnlyBanner";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { useHubSession } from "./useHubSession";

/** Newest-first ordering: createdAt DESC, falling back to updatedAt DESC. */
function newestFirst(a: WikiPage, b: WikiPage): number {
  const createdCompare = (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  if (createdCompare !== 0) return createdCompare;
  const updatedCompare = (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
  if (updatedCompare !== 0) return updatedCompare;
  return a.title.localeCompare(b.title);
}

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
  subPostCountByParent,
}: {
  heading: string;
  intro: string;
  links: QuickLink[];
  icon: typeof Compass;
  accent: "sage" | "glow";
  subPostCountByParent: Map<string, number>;
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: "easeOut" }}
      className="flex flex-col rounded-2xl border border-border bg-card p-5 shadow-sm"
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
        <div className="min-w-0">
          <h2 className="font-serif-display text-lg leading-snug">{heading}</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {intro}
          </p>
        </div>
      </div>

      <ul className="mt-4 space-y-1">
        {links.map((link) => {
          const subCount = subPostCountByParent.get(link.slug) ?? 0;
          return (
            <li key={link.slug}>
              <Link
                href={`/wiki/${link.slug}`}
                className="group flex w-full min-w-0 items-start justify-between gap-3 rounded-xl p-3 no-underline transition-colors hover:bg-muted/60"
              >
                <span className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-primary">
                    <ArrowRight
                      className="size-3.5 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-heading transition-colors group-hover:text-primary">
                      {link.title}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {link.note}
                    </span>
                  </span>
                </span>
                {subCount > 0 ? (
                  <span
                    className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-secondary/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    title={`${subCount} sub-post${subCount === 1 ? "" : "s"}`}
                  >
                    <MessagesSquare className="size-2.5" aria-hidden="true" />
                    {subCount}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </motion.section>
  );
}

export function MainPageClient({ rooms, pages }: MainPageClientProps) {
  const { session } = useHubSession();
  const canCreate = Boolean(session?.authenticated && session?.canEdit);
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const posts = useMemo(
    () =>
      pages
        .filter((page) => page.entryType !== "thread")
        .sort(newestFirst),
    [pages],
  );
  const groups = useMemo(
    () =>
      groupPagesByCategory(posts).map((group) => ({
        ...group,
        pages: [...group.pages].sort(newestFirst),
      })),
    [posts],
  );

  const subPostCountByParent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of pages) {
      if (page.entryType !== "thread" || !page.parentSlug) continue;
      counts.set(page.parentSlug, (counts.get(page.parentSlug) ?? 0) + 1);
    }
    return counts;
  }, [pages]);

  const relatedCountBySlug = useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of pages) {
      counts.set(
        page.slug,
        page.relatedSlugs.filter((slug) => slug !== page.slug).length,
      );
    }
    return counts;
  }, [pages]);

  const recent = useMemo(
    () =>
      [...pages].sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) ||
          a.title.localeCompare(b.title),
      ),
    [pages],
  );

  const visibleGroups =
    activeCategory === "all"
      ? groups
      : groups.filter((group) => group.key === activeCategory);

  return (
    <div className="mx-auto max-w-[960px]">
      {session?.authenticated && session.role === "member" ? (
        <MemberViewOnlyBanner role={session.role} className="mb-4" />
      ) : null}
      <section
        aria-label="About this wiki"
        className="relative overflow-hidden rounded-2xl border border-primary/15 bg-linear-to-br from-[#fff8df] via-[#fffaf0] to-[#f8edd4] p-6 shadow-sm dark:border-sage/25 dark:from-[#13231d] dark:via-[#10201a] dark:to-[#0d1915] sm:p-8"
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/valley-logo.png"
              alt="Valley of the Commons emblem"
              className="size-11 shrink-0 rounded-xl object-contain"
            />
            <span className="inline-flex items-center rounded-full border border-primary/20 bg-card/70 px-3 py-1 text-xs font-medium text-primary dark:border-sage/30 dark:text-foreground">
              Commons Hub, Austria · 4 July – 5 September 2027
            </span>
          </div>

          <div>
            <h1 className="font-serif-display text-3xl leading-tight sm:text-4xl">
              Valley of the Commons Wiki
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground">
              The shared community wiki for Commons Hub, Austria. Read it if you are
              thinking of coming, or if you are already here and want to know how
              the rooms, tools, and house rules work.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {canCreate ? (
              <Button asChild className="shadow-sm">
                <Link href="/create" className="no-underline">
                  <Plus aria-hidden="true" />
                  New post
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link href="/rooms" className="no-underline">
                <DoorOpen aria-hidden="true" />
                Browse Spaces
              </Link>
            </Button>
          </div>
        </div>
      </section>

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
          subPostCountByParent={subPostCountByParent}
        />
        <QuickStartCard
          heading="Already at Commons Hub?"
          intro="The practical guides for everyday life around the building."
          links={HERE_LINKS}
          icon={MapPin}
          accent="glow"
          subPostCountByParent={subPostCountByParent}
        />
      </section>

      <section className="mt-12" aria-labelledby="directory-heading">
        <h2 id="directory-heading" className="font-serif-display text-2xl">
          Posts Directory
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Every published post, newest first and grouped by category.
        </p>

        <div
          role="tablist"
          aria-label="Filter posts by category"
          className="mt-4 flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === "all"}
            onClick={() => setActiveCategory("all")}
            className={
              activeCategory === "all"
                ? "inline-flex items-center gap-1.5 rounded-full border border-primary bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                : "inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:text-heading"
            }
          >
            All
            <span className="text-[10px] opacity-75">{posts.length}</span>
          </button>
          {groups.map((group) => {
            const active = activeCategory === group.key;
            return (
              <button
                key={group.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(group.key)}
                className={
                  active
                    ? "inline-flex items-center gap-1.5 rounded-full border border-primary bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                    : "inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:text-heading"
                }
              >
                {group.label}
                <span className="text-[10px] opacity-75">
                  {group.pages.length}
                </span>
              </button>
            );
          })}
        </div>

        {groups.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            No posts have been published yet.
          </p>
        ) : (
          <div className="mt-6 space-y-8">
            {visibleGroups.map((group) => (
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
                        className="group flex min-w-0 flex-col rounded-xl border border-border bg-card p-4 no-underline shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold leading-snug text-heading transition-colors group-hover:text-primary">
                            {page.title}
                          </span>
                          <ArrowRight
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                            aria-hidden="true"
                          />
                        </div>
                        <p className="mt-1.5 line-clamp-1 text-sm leading-relaxed text-muted-foreground">
                          {page.summary || "No summary yet."}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="secondary"
                            className="text-[11px] font-normal"
                          >
                            {categoryLabel(page.category)}
                          </Badge>
                          <Badge
                            variant="outline"
                            className="text-[11px] font-normal"
                          >
                            {roomNameForPage(page, rooms)}
                          </Badge>
                          {subCount > 0 ? (
                            <Badge
                              variant="outline"
                              className="gap-1 text-[11px] font-normal"
                              title={`${subCount} sub-post${subCount === 1 ? "" : "s"}`}
                            >
                              <MessagesSquare
                                className="size-3"
                                aria-hidden="true"
                              />
                              {subCount} sub-post
                              {subCount === 1 ? "" : "s"}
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
                        <p className="mt-2 text-[11px] text-muted-foreground">
                          Updated {formatDate(page.updatedAt)}
                        </p>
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
        <div className="mt-4 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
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
                    className="transition-colors duration-150 hover:bg-muted/50"
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/wiki/${page.slug}`}
                        className="font-medium text-heading no-underline transition-colors hover:text-primary"
                      >
                        {page.title}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <Badge
                        variant={
                          page.entryType === "thread" ? "outline" : "secondary"
                        }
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
