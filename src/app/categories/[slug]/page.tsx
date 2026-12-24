import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CategoryFeedClient, type FeedCategory } from "@/components/CategoryFeedClient";
import { WikiShell } from "@/components/WikiShell";
import { countThreadsByParentSlug, listRooms, listWikiPages } from "@/lib/db";
import { listCategories } from "@/lib/curator";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function findCategoryBySlug(slug: string): FeedCategory | null {
  const decoded = safeDecode(slug).trim();
  const lower = decoded.toLowerCase();
  const categories = listCategories();
  const match =
    categories.find((category) => category.slug.toLowerCase() === lower) ||
    categories.find((category) => category.id === decoded) ||
    categories.find((category) => category.name.toLowerCase() === lower);
  return match ?? null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  await ensurePgHydrated();
  const { slug } = await params;
  const category = findCategoryBySlug(slug);
  if (!category) return { title: "Category not found" };
  return {
    title: category.name,
    description: category.description || `Posts in ${category.name}.`,
  };
}

export default async function CategoryFeedPage({ params }: { params: Params }) {
  await ensurePgHydrated();
  const { slug } = await params;
  const category = findCategoryBySlug(slug);
  if (!category) notFound();

  const rooms = listRooms();
  const allPages = listWikiPages({ status: "published" });
  const categorySlug = category.slug.trim().toLowerCase();
  const categoryName = category.name.trim().toLowerCase();

  const posts = allPages.filter((page) => {
    if (page.entryType === "thread") return false;
    if (page.categoryId && page.categoryId === category.id) return true;
    const legacy = (page.category ?? "").trim().toLowerCase();
    if (!legacy) return false;
    return legacy === categorySlug || legacy === categoryName;
  });

  const threadCounts = countThreadsByParentSlug();

  return (
    <WikiShell rooms={rooms} pages={allPages}>
      <CategoryFeedClient
        category={{
          id: category.id,
          name: category.name,
          slug: category.slug,
          description: category.description,
          color: category.color,
          icon: category.icon,
        }}
        initialPosts={posts}
        rooms={rooms}
        threadCounts={threadCounts}
      />
    </WikiShell>
  );
}
