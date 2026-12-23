"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  Bean,
  Bike,
  BookOpen,
  Box,
  BriefcaseMedical,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Drill,
  Drum,
  Flashlight,
  Flame,
  Footprints,
  Guitar,
  Loader2,
  Mic,
  Milk,
  Mountain,
  Music,
  Package,
  Pencil,
  Piano,
  Plus,
  PlugZap,
  Printer,
  Projector,
  Screwdriver,
  Search,
  SlidersHorizontal,
  Speaker,
  Sun,
  Tent,
  Trash2,
  Utensils,
  Video,
  Wrench,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";

import type { Room } from "@/lib/db";
import type {
  InventoryCategory,
  InventoryItem,
  InventoryStatus,
} from "@/lib/inventory";
import { cn } from "@/lib/utils";

import { InventoryItemArtwork } from "./InventoryItemArtwork";
import { useToast } from "./Toast";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";
import { Textarea } from "./ui/textarea";
import { useHubSession } from "./useHubSession";

interface InventoryShelfClientProps {
  initialCategories: InventoryCategory[];
  initialItems: InventoryItem[];
  rooms: Room[];
}

const STATUS_ORDER: InventoryStatus[] = ["available", "in_use", "maintenance"];

const STATUS_META: Record<
  InventoryStatus,
  { label: string; dot: string; badge: string }
> = {
  available: {
    label: "Available",
    dot: "bg-emerald-500",
    badge:
      "border-emerald-600/25 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/30 dark:text-emerald-300",
  },
  in_use: {
    label: "In Use",
    dot: "bg-amber-500",
    badge:
      "border-amber-600/25 bg-amber-500/10 text-amber-800 dark:border-amber-400/30 dark:text-amber-300",
  },
  maintenance: {
    label: "Needs Repair",
    dot: "bg-rose-500",
    badge:
      "border-rose-600/25 bg-rose-500/10 text-rose-800 dark:border-rose-400/30 dark:text-rose-300",
  },
};

const DEFAULT_CATEGORY_COLOR = "#60987e";
const NO_ROOM_VALUE = "__none__";

const STATUS_GLOW: Record<InventoryStatus, string> = {
  available: "inv-status-glow-emerald text-emerald-500",
  in_use: "inv-status-glow-amber text-amber-500",
  maintenance: "inv-status-glow-coral text-[#f7a297]",
};

const slideVariants = {
  enter: (direction: number) => ({
    x: direction >= 0 ? 72 : -72,
    opacity: 0,
  }),
  center: { x: 0, opacity: 1 },
  exit: (direction: number) => ({
    x: direction >= 0 ? -72 : 72,
    opacity: 0,
  }),
};

const slideTransition = {
  type: "spring" as const,
  stiffness: 320,
  damping: 32,
  mass: 0.85,
};

interface ShelfGroup {
  label: string;
  items: InventoryItem[];
}

interface CategoryFormState {
  name: string;
  slug: string;
  description: string;
  icon: string;
  color: string;
  sortOrder: string;
}

interface ItemFormState {
  categoryId: string;
  name: string;
  icon: string;
  imageUrl: string;
  shelfLabel: string;
  slotOrder: string;
  quantity: string;
  status: InventoryStatus;
  accessRole: string;
  prerequisites: string;
  setupNotes: string;
  linkedPostSlug: string;
  roomId: string;
  description: string;
}

function sortCategories(list: InventoryCategory[]): InventoryCategory[] {
  return [...list].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function groupItemsIntoShelves(items: InventoryItem[]): ShelfGroup[] {
  const sorted = [...items].sort(
    (a, b) =>
      (a.shelfLabel.trim() || "Unsorted Shelf").localeCompare(
        b.shelfLabel.trim() || "Unsorted Shelf",
      ) ||
      a.slotOrder - b.slotOrder ||
      a.name.localeCompare(b.name),
  );
  const groups = new Map<string, InventoryItem[]>();
  for (const item of sorted) {
    const label = item.shelfLabel.trim() || "Unsorted Shelf";
    const existing = groups.get(label);
    if (existing) existing.push(item);
    else groups.set(label, [item]);
  }
  return Array.from(groups.entries()).map(([label, shelfItems]) => ({
    label,
    items: shelfItems,
  }));
}

const INVENTORY_ICON_MAP: Record<string, LucideIcon> = {
  box: Box,
  package: Package,
  wrench: Wrench,
  flame: Flame,
  printer: Printer,
  activity: Activity,
  drill: Drill,
  screwdriver: Screwdriver,
  "plug-zap": PlugZap,
  music: Music,
  guitar: Guitar,
  piano: Piano,
  drum: Drum,
  mic: Mic,
  "sliders-horizontal": SlidersHorizontal,
  coffee: Coffee,
  bean: Bean,
  milk: Milk,
  utensils: Utensils,
  speaker: Speaker,
  projector: Projector,
  sun: Sun,
  video: Video,
  mountain: Mountain,
  footprints: Footprints,
  flashlight: Flashlight,
  "briefcase-medical": BriefcaseMedical,
  tent: Tent,
  bike: Bike,
};

const EMOJI_PATTERN = /[^\x20-\x7E]/;

function InventoryIcon({
  icon,
  className,
  emojiClassName,
  strokeWidth = 1.6,
}: {
  icon?: string | null;
  className?: string;
  emojiClassName?: string;
  strokeWidth?: number;
}) {
  const raw = (icon ?? "").trim();
  if (raw && EMOJI_PATTERN.test(raw)) {
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center leading-none select-none",
          emojiClassName ?? className,
        )}
        aria-hidden="true"
      >
        {raw}
      </span>
    );
  }
  const IconComponent = INVENTORY_ICON_MAP[raw.toLowerCase()] ?? Package;
  return (
    <IconComponent
      className={cn("shrink-0", className)}
      strokeWidth={strokeWidth}
      aria-hidden="true"
    />
  );
}

function ItemVisual({
  item,
  categorySlug,
  categoryIcon,
  className,
  artworkClassName,
  imageClassName,
  emojiClassName,
}: {
  item: InventoryItem;
  categorySlug?: string | null;
  categoryIcon?: string | null;
  className?: string;
  artworkClassName?: string;
  imageClassName?: string;
  emojiClassName?: string;
}) {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const imageUrl =
    item.imageUrl && item.imageUrl !== failedImageUrl ? item.imageUrl : null;

  if (imageUrl) {
    return (
      <span
        className={cn(
          "relative flex shrink-0 items-end justify-center",
          className,
        )}
        aria-hidden="true"
      >
        <span className="inv-item-light" aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          onError={() => setFailedImageUrl(imageUrl)}
          className={cn(
            "relative z-[1] h-full w-full object-contain object-bottom drop-shadow-[0_6px_5px_rgba(22,46,38,0.28)]",
            imageClassName,
          )}
        />
      </span>
    );
  }

  const raw = (item.icon ?? "").trim();
  if (raw && EMOJI_PATTERN.test(raw)) {
    return (
      <span
        className={cn(
          "flex shrink-0 items-center justify-center leading-none select-none",
          className,
        )}
        aria-hidden="true"
      >
        <span className={emojiClassName}>{raw}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center",
        className,
      )}
      aria-hidden="true"
    >
      <InventoryItemArtwork
        item={item}
        categorySlug={categorySlug}
        categoryIcon={categoryIcon}
        className={cn(
          "h-full w-full drop-shadow-[0_6px_4px_rgba(22,46,38,0.24)]",
          artworkClassName,
        )}
      />
    </span>
  );
}

function InventorySlot({
  item,
  category,
  spaceName,
  onOpen,
}: {
  item: InventoryItem;
  category?: InventoryCategory | null;
  spaceName?: string | null;
  onOpen: (item: InventoryItem) => void;
}) {
  const meta = STATUS_META[item.status] ?? STATUS_META.available;
  const glow = STATUS_GLOW[item.status] ?? STATUS_GLOW.available;
  const roleHint =
    item.accessRole && item.accessRole.toLowerCase() !== "open to all"
      ? item.accessRole
      : null;
  const microHint = [roleHint, spaceName ?? null].filter(Boolean).join(" · ") ||
    item.accessRole ||
    "Open to all";

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-label={`${item.name}, ${meta.label}, quantity ${item.quantity}`}
      className="group relative flex w-full flex-col items-center rounded-xl px-1 pt-1.5 pb-1 text-center outline-none transition-transform duration-200 ease-out will-change-transform hover:z-20 hover:-translate-y-1.5 hover:scale-[1.03] focus-visible:z-20 focus-visible:-translate-y-1.5 focus-visible:scale-[1.03] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:translate-y-0 active:scale-100"
    >
      <span className="relative flex w-full flex-col items-center">
        <span
          className={cn(
            "absolute top-0.5 left-0.5 z-10 size-2.5 rounded-full",
            meta.dot,
            glow,
          )}
          title={meta.label}
          aria-label={`Status: ${meta.label}`}
          role="img"
        />
        <span className="absolute top-0 right-0 z-10 inline-flex items-center rounded-full border border-border bg-card/95 px-1.5 py-0.5 text-[10px] leading-none font-bold text-foreground tabular-nums shadow-sm">
          ×{item.quantity}
        </span>

        <ItemVisual
          item={item}
          categorySlug={category?.slug}
          categoryIcon={category?.icon}
          className="mt-1 h-[132px] w-[132px] items-end justify-center transition-[filter] duration-200 group-hover:brightness-[1.04] sm:h-[140px] sm:w-[140px]"
          emojiClassName="text-5xl sm:text-[3.2rem]"
        />

        <span className="pointer-events-none absolute top-[58%] left-1/2 z-20 w-max max-w-[10rem] -translate-x-1/2 translate-y-1 truncate rounded-full border border-border bg-card/95 px-2 py-0.5 text-[9px] font-medium text-muted-foreground opacity-0 shadow-md transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
          {microHint}
        </span>

        <span
          className="inv-contact-shadow mt-0.5 block h-2.5 shrink-0"
          aria-hidden="true"
        />

        <span className="mt-0.5 line-clamp-2 max-w-full rounded-md border border-border bg-card/95 px-1.5 py-0.5 text-[10.5px] leading-tight font-semibold text-heading shadow-[0_2px_3px_rgba(22,46,38,0.16)] dark:shadow-[0_2px_4px_rgba(0,0,0,0.45)]">
          {item.name}
        </span>
      </span>
    </button>
  );
}

function EmptySlot() {
  return (
    <div
      aria-hidden="true"
      className="flex h-full min-h-[150px] items-stretch justify-center px-1 pt-1.5 pb-1"
    >
      <div className="inv-empty-slot flex h-full min-h-[150px] w-full items-end justify-center pb-2">
        <span className="inv-empty-silhouette" />
      </div>
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

export function InventoryShelfClient({
  initialCategories,
  initialItems,
  rooms,
}: InventoryShelfClientProps) {
  const router = useRouter();
  const { session } = useHubSession();
  const { toast } = useToast();

  const isMember = Boolean(session?.authenticated && session?.canEdit);
  const canManage = Boolean(session?.authenticated && session?.canManageRooms);

  const [categories, setCategories] = useState<InventoryCategory[]>(() =>
    sortCategories(initialCategories),
  );
  const [items, setItems] = useState<InventoryItem[]>(initialItems);
  const [activeId, setActiveId] = useState<string>(
    () => sortCategories(initialCategories)[0]?.id ?? "",
  );
  const [direction, setDirection] = useState(1);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Category form state
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<InventoryCategory | null>(
    null,
  );
  const [categoryForm, setCategoryForm] = useState<CategoryFormState>({
    name: "",
    slug: "",
    description: "",
    icon: "🗂️",
    color: DEFAULT_CATEGORY_COLOR,
    sortOrder: "0",
  });
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categorySaving, setCategorySaving] = useState(false);

  // Item form state
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [itemForm, setItemForm] = useState<ItemFormState>({
    categoryId: "",
    name: "",
    icon: "📦",
    imageUrl: "",
    shelfLabel: "Main Shelf",
    slotOrder: "0",
    quantity: "1",
    status: "available",
    accessRole: "",
    prerequisites: "",
    setupNotes: "",
    linkedPostSlug: "",
    roomId: NO_ROOM_VALUE,
    description: "",
  });
  const [itemError, setItemError] = useState<string | null>(null);
  const [itemSaving, setItemSaving] = useState(false);

  // Delete confirmations
  const [deletingCategory, setDeletingCategory] = useState<InventoryCategory | null>(
    null,
  );
  const [deleteCategoryBusy, setDeleteCategoryBusy] = useState(false);
  const [deletingItem, setDeletingItem] = useState<InventoryItem | null>(null);
  const [deleteItemBusy, setDeleteItemBusy] = useState(false);

  // Status toggle busy tracking
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const sortedCategories = categories;
  const activeIndex = sortedCategories.findIndex(
    (category) => category.id === activeId,
  );
  const safeIndex = activeIndex >= 0 ? activeIndex : 0;
  const activeCategory = sortedCategories[safeIndex] ?? null;

  useEffect(() => {
    if (sortedCategories.length === 0) {
      if (activeId !== "") setActiveId("");
      return;
    }
    if (!sortedCategories.some((category) => category.id === activeId)) {
      setActiveId(sortedCategories[0].id);
    }
  }, [sortedCategories, activeId]);

  const roomById = useMemo(() => {
    const map = new Map<string, Room>();
    for (const room of rooms) map.set(room.id, room);
    return map;
  }, [rooms]);

  const categoryById = useMemo(() => {
    const map = new Map<string, InventoryCategory>();
    for (const category of categories) map.set(category.id, category);
    return map;
  }, [categories]);

  const itemCountByCategory = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const trimmedQuery = search.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  const matchingCategories = useMemo(() => {
    if (!normalizedQuery) return [];
    return categories.filter((category) =>
      [
        category.name,
        category.slug,
        category.description,
        category.icon,
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [categories, normalizedQuery]);

  const matchingItems = useMemo(() => {
    if (!normalizedQuery) return [];
    return items.filter((item) => {
      const category = categoryById.get(item.categoryId);
      const meta = STATUS_META[item.status] ?? STATUS_META.available;
      return [
        item.name,
        item.description,
        item.shelfLabel,
        item.icon,
        item.accessRole,
        item.prerequisites,
        item.setupNotes,
        item.status,
        meta.label,
        category?.name ?? "",
        category?.slug ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [items, normalizedQuery, categoryById]);

  const activeCategoryItems = useMemo(
    () => (activeCategory ? items.filter((item) => item.categoryId === activeCategory.id) : []),
    [activeCategory, items],
  );

  const shelves = useMemo(
    () => groupItemsIntoShelves(activeCategoryItems),
    [activeCategoryItems],
  );

  const selectedItem = useMemo(
    () => (selectedId ? items.find((item) => item.id === selectedId) ?? null : null),
    [items, selectedId],
  );

  const selectedCategory = selectedItem
    ? categoryById.get(selectedItem.categoryId) ?? null
    : null;
  const selectedSpace = selectedItem?.roomId
    ? rooms.find((room) => room.id === selectedItem.roomId) ?? null
    : null;

  const goToIndex = useCallback(
    (index: number) => {
      if (sortedCategories.length === 0) return;
      const clamped = Math.max(
        0,
        Math.min(sortedCategories.length - 1, index),
      );
      const target = sortedCategories[clamped];
      if (!target || target.id === activeId) return;
      setDirection(clamped > safeIndex ? 1 : -1);
      setActiveId(target.id);
    },
    [activeId, safeIndex, sortedCategories],
  );

  const goPrev = useCallback(
    () => goToIndex(safeIndex - 1),
    [goToIndex, safeIndex],
  );
  const goNext = useCallback(
    () => goToIndex(safeIndex + 1),
    [goToIndex, safeIndex],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (
        isSearching ||
        selectedId ||
        categoryDialogOpen ||
        itemDialogOpen ||
        deletingCategory ||
        deletingItem
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isSearching,
    selectedId,
    categoryDialogOpen,
    itemDialogOpen,
    deletingCategory,
    deletingItem,
    goPrev,
    goNext,
  ]);

  useEffect(() => {
    if (isSearching || !activeId) return;
    pillRefs.current[activeId]?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [activeId, isSearching]);

  const jumpToCategory = useCallback(
    (categoryId: string) => {
      const index = sortedCategories.findIndex(
        (category) => category.id === categoryId,
      );
      if (index < 0) return;
      setDirection(index > safeIndex ? 1 : -1);
      setActiveId(categoryId);
      setSearch("");
    },
    [safeIndex, sortedCategories],
  );

  async function updateItemStatus(item: InventoryItem, status: InventoryStatus) {
    if (!isMember || statusBusyId || item.status === status) return;
    setStatusBusyId(item.id);
    try {
      const response = await fetch(
        `/api/inventory/items/${encodeURIComponent(item.id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ status }),
        },
      );
      const data = (await response.json().catch(() => null)) as
        | { item?: InventoryItem; message?: string }
        | null;
      if (!response.ok || !data?.item) {
        toast("Could not update status", {
          description: data?.message || "Please try again.",
          variant: "error",
        });
        return;
      }
      const saved = data.item;
      setItems((previous) =>
        previous.map((entry) => (entry.id === saved.id ? saved : entry)),
      );
      toast("Status updated", {
        description: `${saved.name} is now ${(STATUS_META[saved.status] ?? STATUS_META.available).label}.`,
        variant: "success",
      });
      router.refresh();
    } catch {
      toast("Could not reach the server", { variant: "error" });
    } finally {
      setStatusBusyId(null);
    }
  }

  // ---- Category CRUD ----

  function openCreateCategory() {
    setEditingCategory(null);
    setCategoryForm({
      name: "",
      slug: "",
      description: "",
      icon: "🗂️",
      color: DEFAULT_CATEGORY_COLOR,
      sortOrder: String(categories.length),
    });
    setCategoryError(null);
    setCategoryDialogOpen(true);
  }

  function openEditCategory(category: InventoryCategory) {
    setEditingCategory(category);
    setCategoryForm({
      name: category.name,
      slug: category.slug,
      description: category.description,
      icon: category.icon || "🗂️",
      color: category.color || DEFAULT_CATEGORY_COLOR,
      sortOrder: String(category.sortOrder),
    });
    setCategoryError(null);
    setCategoryDialogOpen(true);
  }

  function handleCategoryDialogChange(open: boolean) {
    setCategoryDialogOpen(open);
    if (!open) setCategoryError(null);
  }

  async function handleCategorySave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (categorySaving) return;
    setCategoryError(null);

    const name = categoryForm.name.trim();
    if (!name) {
      setCategoryError("Category name is required.");
      return;
    }
    const slug = slugify(categoryForm.slug) || slugify(name);
    if (!slug) {
      setCategoryError("Slug is required.");
      return;
    }
    const parsedSortOrder = Number(categoryForm.sortOrder);

    setCategorySaving(true);
    const url = editingCategory
      ? `/api/inventory/categories/${encodeURIComponent(editingCategory.id)}`
      : "/api/inventory/categories";
    try {
      const response = await fetch(url, {
        method: editingCategory ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name,
          slug,
          description: categoryForm.description.trim(),
          icon: categoryForm.icon.trim() || "🗂️",
          color: categoryForm.color.trim() || DEFAULT_CATEGORY_COLOR,
          sortOrder: Number.isFinite(parsedSortOrder) ? parsedSortOrder : 0,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { category?: InventoryCategory; message?: string }
        | null;
      if (!response.ok || !data?.category) {
        setCategoryError(data?.message || "Could not save the category.");
        return;
      }
      const saved = data.category;
      setCategories((previous) =>
        sortCategories(
          editingCategory
            ? previous.map((category) =>
                category.id === saved.id ? saved : category,
              )
            : [...previous, saved],
        ),
      );
      if (!editingCategory) {
        setDirection(1);
        setActiveId(saved.id);
      }
      setCategoryDialogOpen(false);
      toast(editingCategory ? "Category updated" : "Category added", {
        description: saved.name,
        variant: "success",
      });
      router.refresh();
    } catch {
      setCategoryError("Could not reach the server.");
    } finally {
      setCategorySaving(false);
    }
  }

  async function handleDeleteCategory() {
    if (!deletingCategory || deleteCategoryBusy) return;
    setDeleteCategoryBusy(true);
    try {
      const response = await fetch(
        `/api/inventory/categories/${encodeURIComponent(deletingCategory.id)}`,
        { method: "DELETE", headers: { Accept: "application/json" } },
      );
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        toast("Could not delete category", {
          description: data?.message || "Please try again.",
          variant: "error",
        });
        return;
      }
      const removed = deletingCategory;
      setCategories((previous) =>
        previous.filter((category) => category.id !== removed.id),
      );
      setItems((previous) =>
        previous.filter((item) => item.categoryId !== removed.id),
      );
      setDeletingCategory(null);
      toast("Category deleted", {
        description: removed.name,
        variant: "success",
      });
      router.refresh();
    } catch {
      toast("Could not reach the server", { variant: "error" });
    } finally {
      setDeleteCategoryBusy(false);
    }
  }

  // ---- Item CRUD ----

  function openCreateItem(categoryId?: string) {
    const fallbackCategory =
      categoryId ?? activeCategory?.id ?? categories[0]?.id ?? "";
    setEditingItem(null);
    setItemForm({
      categoryId: fallbackCategory,
      name: "",
      icon: "📦",
      imageUrl: "",
      shelfLabel: "Main Shelf",
      slotOrder: "0",
      quantity: "1",
      status: "available",
      accessRole: "",
      prerequisites: "",
      setupNotes: "",
      linkedPostSlug: "",
      roomId: NO_ROOM_VALUE,
      description: "",
    });
    setItemError(null);
    setItemDialogOpen(true);
  }

  function openEditItem(item: InventoryItem) {
    setActiveId(item.categoryId);
    setSelectedId(null);
    setEditingItem(item);
    setItemForm({
      categoryId: item.categoryId,
      name: item.name,
      icon: item.icon || "📦",
      imageUrl: item.imageUrl ?? "",
      shelfLabel: item.shelfLabel,
      slotOrder: String(item.slotOrder),
      quantity: String(item.quantity),
      status: item.status,
      accessRole: item.accessRole,
      prerequisites: item.prerequisites,
      setupNotes: item.setupNotes,
      linkedPostSlug: item.linkedPostSlug ?? "",
      roomId:
        item.roomId && rooms.some((room) => room.id === item.roomId)
          ? item.roomId
          : NO_ROOM_VALUE,
      description: item.description,
    });
    setItemError(null);
    setItemDialogOpen(true);
  }

  function handleItemDialogChange(open: boolean) {
    setItemDialogOpen(open);
    if (!open) setItemError(null);
  }

  async function handleItemSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (itemSaving) return;
    setItemError(null);

    const name = itemForm.name.trim();
    if (!name) {
      setItemError("Item name is required.");
      return;
    }
    if (!itemForm.categoryId) {
      setItemError("Please choose a category.");
      return;
    }
    const parsedSlotOrder = Number(itemForm.slotOrder);
    const parsedQuantity = Number(itemForm.quantity);

    setItemSaving(true);
    const url = editingItem
      ? `/api/inventory/items/${encodeURIComponent(editingItem.id)}`
      : "/api/inventory/items";
    try {
      const response = await fetch(url, {
        method: editingItem ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          categoryId: itemForm.categoryId,
          name,
          icon: itemForm.icon.trim() || "📦",
          imageUrl: itemForm.imageUrl.trim() || null,
          shelfLabel: itemForm.shelfLabel.trim() || "Main Shelf",
          slotOrder: Number.isFinite(parsedSlotOrder) ? parsedSlotOrder : 0,
          quantity:
            Number.isFinite(parsedQuantity) && parsedQuantity > 0
              ? Math.floor(parsedQuantity)
              : 1,
          status: itemForm.status,
          accessRole: itemForm.accessRole.trim(),
          prerequisites: itemForm.prerequisites.trim(),
          setupNotes: itemForm.setupNotes.trim(),
          linkedPostSlug: itemForm.linkedPostSlug.trim() || null,
          roomId:
            itemForm.roomId === NO_ROOM_VALUE ? null : itemForm.roomId,
          description: itemForm.description.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { item?: InventoryItem; message?: string }
        | null;
      if (!response.ok || !data?.item) {
        setItemError(data?.message || "Could not save the item.");
        return;
      }
      const saved = data.item;
      setItems((previous) =>
        editingItem
          ? previous.map((item) => (item.id === saved.id ? saved : item))
          : [...previous, saved],
      );
      if (!editingItem) {
        setDirection(1);
        setActiveId(saved.categoryId);
      }
      setItemDialogOpen(false);
      toast(editingItem ? "Item updated" : "Item added", {
        description: saved.name,
        variant: "success",
      });
      router.refresh();
    } catch {
      setItemError("Could not reach the server.");
    } finally {
      setItemSaving(false);
    }
  }

  async function handleDeleteItem() {
    if (!deletingItem || deleteItemBusy) return;
    setDeleteItemBusy(true);
    try {
      const response = await fetch(
        `/api/inventory/items/${encodeURIComponent(deletingItem.id)}`,
        { method: "DELETE", headers: { Accept: "application/json" } },
      );
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        toast("Could not delete item", {
          description: data?.message || "Please try again.",
          variant: "error",
        });
        return;
      }
      const removed = deletingItem;
      setItems((previous) => previous.filter((item) => item.id !== removed.id));
      if (selectedId === removed.id) setSelectedId(null);
      setDeletingItem(null);
      toast("Item deleted", {
        description: removed.name,
        variant: "success",
      });
      router.refresh();
    } catch {
      toast("Could not reach the server", { variant: "error" });
    } finally {
      setDeleteItemBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1280px] overflow-x-hidden">
      <header className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-border pb-2.5">
        <div className="min-w-0 flex-1 basis-52">
          <h1 className="font-serif-display text-2xl leading-tight break-words sm:text-[1.65rem]">
            Shelf Inventory
          </h1>
          <p className="text-xs leading-snug break-words text-muted-foreground sm:truncate">
            Tools, supplies, and shared gear across the Commons — grouped by
            shelf, ready to borrow.
          </p>
        </div>

        <div className="relative w-full sm:w-60 lg:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search items, shelves, categories…"
            aria-label="Search inventory"
            className="h-9 rounded-full bg-card pr-9 pl-9 text-sm shadow-sm"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              title="Clear search"
              className="absolute top-1/2 right-2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {STATUS_ORDER.map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span
                className={cn("size-2 rounded-full", STATUS_META[status].dot)}
                aria-hidden="true"
              />
              {STATUS_META[status].label}
            </span>
          ))}
          <span className="hidden items-center gap-1 xl:inline-flex">
            <kbd className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px] leading-none">
              ←
            </kbd>
            <kbd className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px] leading-none">
              →
            </kbd>
          </span>
        </div>

        {canManage ? (
          <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={openCreateCategory}
              className="min-h-[40px] flex-1 sm:min-h-0 sm:flex-none"
            >
              <Plus />
              Add Category
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => openCreateItem()}
              disabled={categories.length === 0}
              className="min-h-[40px] flex-1 sm:min-h-0 sm:flex-none"
            >
              <Plus />
              Add Item
            </Button>
          </div>
        ) : null}
      </header>

      {/* Horizontal category navigation */}
      {categories.length > 0 ? (
        <div className="mt-2.5 mb-3 flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-9 shrink-0 rounded-full sm:size-7"
            onClick={goPrev}
            disabled={safeIndex <= 0 || categories.length < 2}
            aria-label="Previous category"
            title="Previous category"
          >
            <ChevronLeft />
          </Button>
          <div
            role="tablist"
            aria-label="Inventory categories"
            className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {categories.map((category, index) => {
              const active = index === safeIndex;
              const count = itemCountByCategory.get(category.id) ?? 0;
              return (
                <button
                  key={category.id}
                  ref={(node) => {
                    pillRefs.current[category.id] = node;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => goToIndex(index)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    active
                      ? "scale-[1.04] border-primary/50 bg-primary font-semibold text-primary-foreground shadow-md ring-2 ring-primary/20"
                      : "border-border bg-card text-foreground hover:-translate-y-px hover:border-primary/30 hover:bg-secondary",
                  )}
                >
                  <InventoryIcon
                    icon={category.icon || "box"}
                    className="size-3.5"
                    strokeWidth={1.8}
                  />
                  <span className="max-w-[10rem] truncate">{category.name}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium tabular-nums",
                      active
                        ? "bg-primary-foreground/15 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                    aria-label={`${count} item${count === 1 ? "" : "s"}`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-9 shrink-0 rounded-full sm:size-7"
            onClick={goNext}
            disabled={safeIndex >= categories.length - 1 || categories.length < 2}
            aria-label="Next category"
            title="Next category"
          >
            <ChevronRight />
          </Button>
        </div>
      ) : null}

      {/* Main content */}
      <div>
        <AnimatePresence mode="wait" custom={direction} initial={false}>
          {isSearching ? (
            <motion.div
              key="search-results"
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={slideTransition}
              className="space-y-5"
            >
              {matchingCategories.length > 0 ? (
                <section>
                  <h2 className="font-serif-display text-lg">
                    Matching categories
                  </h2>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {matchingCategories.map((category) => (
                      <button
                        key={category.id}
                        type="button"
                        onClick={() => jumpToCategory(category.id)}
                        className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm text-foreground transition-colors outline-none hover:border-primary/40 hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      >
                        <InventoryIcon
                          icon={category.icon || "box"}
                          className="size-4 text-primary"
                        />
                        <span>{category.name}</span>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {itemCountByCategory.get(category.id) ?? 0}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              <section>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-serif-display text-lg">Matching items</h2>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {matchingItems.length} found
                  </span>
                </div>

                {matchingItems.length === 0 ? (
                  <div className="mt-3 rounded-xl border border-dashed border-border bg-card/60 p-5 text-center text-sm break-words text-muted-foreground sm:p-8">
                    {matchingCategories.length > 0
                      ? `No items match “${trimmedQuery}”, but there are matching categories above.`
                      : `No categories or items match “${trimmedQuery}”.`}
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {matchingItems.map((item) => {
                      const meta =
                        STATUS_META[item.status] ?? STATUS_META.available;
                      const category = categoryById.get(item.categoryId);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedId(item.id)}
                          className="group flex items-center gap-3 rounded-xl border border-border bg-card p-2.5 text-left transition-all duration-150 outline-none hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md focus-visible:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          <span className="relative block shrink-0">
                            <ItemVisual
                              item={item}
                              categorySlug={category?.slug}
                              categoryIcon={category?.icon}
                              className="size-12"
                              emojiClassName="text-2xl"
                            />
                            <span
                              className={cn(
                                "absolute top-1 left-1 size-2 rounded-full ring-2 ring-card",
                                meta.dot,
                              )}
                              title={meta.label}
                              aria-label={`Status: ${meta.label}`}
                              role="img"
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {item.name}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-1.5 py-0.5">
                                <InventoryIcon
                                  icon={category?.icon || "box"}
                                  className="size-3.5 text-primary"
                                  strokeWidth={1.8}
                                />
                                {category?.name ?? "Uncategorized"}
                              </span>
                              <span className="truncate">
                                {item.shelfLabel || "Unsorted Shelf"}
                              </span>
                            </span>
                          </span>
                          <span
                            className={cn(
                              "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap",
                              meta.badge,
                            )}
                          >
                            {meta.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </motion.div>
          ) : !activeCategory ? (
            <motion.div
              key="empty-categories"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="rounded-2xl border border-dashed border-border bg-card/60 p-5 text-center sm:p-10"
            >
              <p className="font-serif-display text-xl text-heading">
                No inventory categories yet
              </p>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                Create a category to start organizing tools, supplies, and
                shared equipment onto shelves.
              </p>
              {canManage ? (
                <Button
                  type="button"
                  size="sm"
                  className="mt-4"
                  onClick={openCreateCategory}
                >
                  <Plus />
                  Add Category
                </Button>
              ) : null}
            </motion.div>
          ) : (
            <motion.div
              key={activeCategory.id}
              custom={direction}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={slideTransition}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.18}
              onDragEnd={(_, info) => {
                const swipe = info.offset.x + info.velocity.x * 0.25;
                if (swipe < -80) goNext();
                else if (swipe > 80) goPrev();
              }}
              className="space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="inv-category-plaque shrink-0">
                    <InventoryIcon
                      icon={activeCategory.icon || "box"}
                      className="size-4"
                      strokeWidth={1.9}
                    />
                    <span className="font-serif-display text-base leading-none font-semibold sm:text-[1.05rem]">
                      {activeCategory.name}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                    {activeCategoryItems.length}{" "}
                    {activeCategoryItems.length === 1 ? "item" : "items"}
                  </span>
                  {activeCategory.description ? (
                    <p className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground lg:block">
                      {activeCategory.description}
                    </p>
                  ) : null}
                </div>
                {canManage ? (
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openCreateItem(activeCategory.id)}
                    >
                      <Plus />
                      Add Item
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-10 sm:size-7"
                      onClick={() => openEditCategory(activeCategory)}
                      aria-label={`Edit ${activeCategory.name}`}
                      title="Edit category"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-10 hover:bg-destructive/10 hover:text-destructive sm:size-7"
                      onClick={() => setDeletingCategory(activeCategory)}
                      aria-label={`Delete ${activeCategory.name}`}
                      title="Delete category"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ) : null}
              </div>

              {shelves.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-card/60 p-5 text-center sm:p-10">
                  <p className="font-serif-display text-lg text-heading">
                    These shelves are empty
                  </p>
                  <p className="mx-auto mt-1.5 max-w-sm text-sm break-words text-muted-foreground">
                    Add an item to start filling the{" "}
                    {activeCategory.name.toLowerCase()} shelf.
                  </p>
                  {canManage ? (
                    <Button
                      type="button"
                      size="sm"
                      className="mt-4 min-h-[40px]"
                      onClick={() => openCreateItem(activeCategory.id)}
                    >
                      <Plus />
                      Add Item
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className="inv-cabinet">
                  <div className="inv-cabinet-back">
                    <div className="space-y-3 pb-1.5">
                      {shelves.map((shelf) => {
                        const showEmptySlot = shelf.items.length < 5;
                        const cellCount =
                          shelf.items.length + (showEmptySlot ? 1 : 0);
                        const gridStyle = {
                          "--inv-cols-base": String(Math.min(cellCount, 2)),
                          "--inv-cols-sm": String(Math.min(cellCount, 3)),
                          "--inv-cols-lg": String(Math.min(cellCount, 5)),
                        } as CSSProperties;
                        return (
                          <section key={shelf.label} aria-label={shelf.label}>
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <h3 className="inv-nameplate max-w-[72%]">
                                <span className="truncate">{shelf.label}</span>
                              </h3>
                              <span className="shrink-0 rounded-full border border-[#7a4d28]/25 bg-[#fffaf0]/75 px-2 py-0.5 text-[10px] font-semibold text-[#5d4a35] tabular-nums dark:border-[#fff8df]/10 dark:bg-[#0f1f19]/60 dark:text-[#c8bea4]">
                                {shelf.items.length}{" "}
                                {shelf.items.length === 1 ? "item" : "items"}
                              </span>
                            </div>

                            <div
                              className="inv-shelf-grid grid gap-x-1.5 gap-y-1 pb-1"
                              style={gridStyle}
                            >
                              {shelf.items.map((item) => (
                                <InventorySlot
                                  key={item.id}
                                  item={item}
                                  category={activeCategory}
                                  spaceName={
                                    item.roomId
                                      ? roomById.get(item.roomId)?.name ?? null
                                      : null
                                  }
                                  onOpen={(target) => setSelectedId(target.id)}
                                />
                              ))}
                              {showEmptySlot ? <EmptySlot /> : null}
                            </div>

                            <div className="inv-plank-wrap">
                              <span
                                className="inv-bracket inv-bracket-left"
                                aria-hidden="true"
                              />
                              <span
                                className="inv-bracket inv-bracket-right"
                                aria-hidden="true"
                              />
                              <div className="inv-plank" aria-hidden="true" />
                            </div>
                          </section>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Item detail slide-over drawer */}
      <Sheet
        open={Boolean(selectedItem)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-full gap-0 overflow-x-hidden overflow-y-auto bg-background p-0 sm:max-w-lg [&>button.absolute]:top-2 [&>button.absolute]:right-2 [&>button.absolute]:z-30 [&>button.absolute]:inline-flex [&>button.absolute]:size-10 [&>button.absolute]:items-center [&>button.absolute]:justify-center [&>button.absolute]:rounded-full [&>button.absolute]:bg-card/90 [&>button.absolute]:hover:bg-secondary"
        >
          {selectedItem ? (
            <>
              <div className="relative border-b border-border">
                <div className="inv-plinth inv-cabinet-back">
                  <div className="flex flex-col items-center pb-2">
                    <div className="relative">
                      <ItemVisual
                        item={selectedItem}
                        categorySlug={selectedCategory?.slug}
                        categoryIcon={selectedCategory?.icon}
                        className="h-52 w-52 items-end justify-center sm:h-[220px] sm:w-[220px]"
                        artworkClassName="drop-shadow-[0_10px_8px_rgba(22,46,38,0.28)]"
                        emojiClassName="text-6xl"
                      />
                      <span
                        className={cn(
                          "absolute top-1 left-1 size-3 rounded-full",
                          (STATUS_META[selectedItem.status] ??
                            STATUS_META.available).dot,
                          STATUS_GLOW[selectedItem.status] ??
                            STATUS_GLOW.available,
                        )}
                        aria-hidden="true"
                      />
                      <span className="absolute top-0 right-0 rounded-full border border-border bg-card/95 px-2 py-0.5 text-xs font-bold text-foreground tabular-nums shadow-sm">
                        ×{selectedItem.quantity}
                      </span>
                    </div>
                    <span
                      className="inv-contact-shadow mt-1 block h-3 w-40"
                      aria-hidden="true"
                    />
                  </div>
                </div>
                <div className="inv-plank" aria-hidden="true" />
              </div>

              <SheetHeader className="border-b border-border px-4 py-3 pr-12">
                <SheetTitle className="font-serif-display text-2xl leading-tight text-heading">
                  {selectedItem.name}
                </SheetTitle>
                <SheetDescription asChild>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5">
                      <InventoryIcon
                        icon={selectedCategory?.icon || "box"}
                        className="size-3.5 text-primary"
                        strokeWidth={1.8}
                      />
                      {selectedCategory?.name ?? "Uncategorized"}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium",
                        (
                          STATUS_META[selectedItem.status] ??
                          STATUS_META.available
                        ).badge,
                      )}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          (
                            STATUS_META[selectedItem.status] ??
                            STATUS_META.available
                          ).dot,
                        )}
                        aria-hidden="true"
                      />
                      {
                        (
                          STATUS_META[selectedItem.status] ??
                          STATUS_META.available
                        ).label
                      }
                    </span>
                  </div>
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
                <dl className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border border-border bg-card p-2.5 shadow-sm">
                    <dt className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Shelf location
                    </dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground">
                      {selectedItem.shelfLabel || "Unsorted Shelf"}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-2.5 shadow-sm">
                    <dt className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Space
                    </dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground">
                      {selectedSpace?.name ?? "Shared / unassigned"}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-2.5 shadow-sm">
                    <dt className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Quantity
                    </dt>
                    <dd className="mt-0.5 text-sm font-medium text-foreground tabular-nums">
                      ×{selectedItem.quantity}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-2.5 shadow-sm">
                    <dt className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Status
                    </dt>
                    <dd className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-foreground">
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          (
                            STATUS_META[selectedItem.status] ??
                            STATUS_META.available
                          ).dot,
                        )}
                        aria-hidden="true"
                      />
                      {
                        (
                          STATUS_META[selectedItem.status] ??
                          STATUS_META.available
                        ).label
                      }
                    </dd>
                  </div>
                </dl>

                <div className="flex items-start gap-2.5 rounded-xl border border-primary/20 bg-primary/5 p-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-card text-primary">
                    <InventoryIcon icon="package" className="size-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Who can use it / Role required
                    </p>
                    <p className="mt-0.5 inline-flex rounded-full border border-border bg-card px-2 py-0.5 text-xs font-semibold text-foreground">
                      {selectedItem.accessRole || "Not specified yet."}
                    </p>
                  </div>
                </div>

                {selectedItem.description ? (
                  <DetailSection title="Description">
                    <p className="text-sm leading-relaxed whitespace-pre-line text-foreground">
                      {selectedItem.description}
                    </p>
                  </DetailSection>
                ) : null}

                <DetailSection title="What you need / Prerequisites">
                  <p className="rounded-xl border border-border bg-card p-3 text-sm leading-relaxed whitespace-pre-line text-foreground">
                    {selectedItem.prerequisites || (
                      <span className="text-muted-foreground">
                        No prerequisites listed.
                      </span>
                    )}
                  </p>
                </DetailSection>

                <DetailSection title="How to set up & use">
                  <p className="rounded-xl border border-border bg-card p-3 text-sm leading-relaxed whitespace-pre-line text-foreground">
                    {selectedItem.setupNotes || (
                      <span className="text-muted-foreground">
                        No setup notes yet.
                      </span>
                    )}
                  </p>
                </DetailSection>

                {selectedItem.linkedPostSlug ? (
                  <Button asChild variant="outline" className="w-full">
                    <Link
                      href={`/wiki/${encodeURIComponent(selectedItem.linkedPostSlug)}`}
                    >
                      <BookOpen />
                      Open linked wiki guide
                    </Link>
                  </Button>
                ) : null}

                {isMember ? (
                  <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                    <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Update status
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {STATUS_ORDER.map((status) => {
                        const meta = STATUS_META[status];
                        const active = selectedItem.status === status;
                        const busy = statusBusyId === selectedItem.id;
                        return (
                          <button
                            key={status}
                            type="button"
                            disabled={busy}
                            aria-pressed={active}
                            onClick={() =>
                              void updateItemStatus(selectedItem, status)
                            }
                            className={cn(
                              "flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                              active
                                ? cn(meta.badge, "ring-1 ring-ring/40")
                                : "border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground",
                            )}
                          >
                            {busy && active ? (
                              <Loader2
                                className="size-3 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  meta.dot,
                                )}
                                aria-hidden="true"
                              />
                            )}
                            {meta.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-border bg-card/60 px-3 py-2.5 text-xs text-muted-foreground">
                    Read-only view — sign in with editor access to update item status.
                  </p>
                )}

                {canManage ? (
                  <div className="flex items-center gap-2 border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => openEditItem(selectedItem)}
                    >
                      <Pencil />
                      Edit item
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setDeletingItem(selectedItem)}
                    >
                      <Trash2 />
                      Delete
                    </Button>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Category form dialog */}
      <Dialog open={categoryDialogOpen} onOpenChange={handleCategoryDialogChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingCategory ? "Edit category" : "Add category"}
            </DialogTitle>
            <DialogDescription>
              {editingCategory
                ? "Update this shelf category's name, icon, color, and ordering."
                : "Create a new shelf category for organizing inventory."}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(event) => void handleCategorySave(event)}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-[1fr_5.5rem]">
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-category-name"
                  className="text-sm font-medium text-foreground"
                >
                  Name
                </label>
                <Input
                  id="inventory-category-name"
                  value={categoryForm.name}
                  onChange={(event) =>
                    setCategoryForm((previous) => ({
                      ...previous,
                      name: event.target.value,
                    }))
                  }
                  placeholder="e.g. Workshop Tools"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-category-icon"
                  className="text-sm font-medium text-foreground"
                >
                  Icon
                </label>
                <Input
                  id="inventory-category-icon"
                  value={categoryForm.icon}
                  onChange={(event) =>
                    setCategoryForm((previous) => ({
                      ...previous,
                      icon: event.target.value,
                    }))
                  }
                  placeholder="🛠️"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-category-slug"
                className="text-sm font-medium text-foreground"
              >
                Slug
              </label>
              <Input
                id="inventory-category-slug"
                value={categoryForm.slug}
                onChange={(event) =>
                  setCategoryForm((previous) => ({
                    ...previous,
                    slug: event.target.value,
                  }))
                }
                placeholder="auto-generated from name"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-category-color"
                  className="text-sm font-medium text-foreground"
                >
                  Accent color
                </label>
                <div className="flex items-center gap-3">
                  <input
                    id="inventory-category-color"
                    type="color"
                    value={
                      /^#[0-9a-f]{6}$/i.test(categoryForm.color)
                        ? categoryForm.color
                        : DEFAULT_CATEGORY_COLOR
                    }
                    onChange={(event) =>
                      setCategoryForm((previous) => ({
                        ...previous,
                        color: event.target.value,
                      }))
                    }
                    className="h-9 w-14 cursor-pointer rounded-md border border-border bg-background p-1"
                  />
                  <span className="font-mono text-xs text-muted-foreground">
                    {categoryForm.color || DEFAULT_CATEGORY_COLOR}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-category-order"
                  className="text-sm font-medium text-foreground"
                >
                  Sort order
                </label>
                <Input
                  id="inventory-category-order"
                  type="number"
                  step={1}
                  value={categoryForm.sortOrder}
                  onChange={(event) =>
                    setCategoryForm((previous) => ({
                      ...previous,
                      sortOrder: event.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-category-description"
                className="text-sm font-medium text-foreground"
              >
                Description
              </label>
              <Textarea
                id="inventory-category-description"
                value={categoryForm.description}
                onChange={(event) =>
                  setCategoryForm((previous) => ({
                    ...previous,
                    description: event.target.value,
                  }))
                }
                placeholder="What lives in this category?"
                rows={3}
              />
            </div>

            {categoryError ? (
              <p className="text-sm text-destructive" role="alert">
                {categoryError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCategoryDialogOpen(false)}
                disabled={categorySaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={categorySaving}>
                {categorySaving ? <Loader2 className="animate-spin" /> : null}
                {categorySaving
                  ? "Saving…"
                  : editingCategory
                    ? "Save changes"
                    : "Add category"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Item form dialog */}
      <Dialog open={itemDialogOpen} onOpenChange={handleItemDialogChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? "Edit item" : "Add item"}
            </DialogTitle>
            <DialogDescription>
              {editingItem
                ? "Update this item's shelf, status, quantity, and usage notes."
                : "Place a new item on a category shelf."}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(event) => void handleItemSave(event)}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-[1fr_5.5rem]">
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-name"
                  className="text-sm font-medium text-foreground"
                >
                  Name
                </label>
                <Input
                  id="inventory-item-name"
                  value={itemForm.name}
                  onChange={(event) =>
                    setItemForm((previous) => ({
                      ...previous,
                      name: event.target.value,
                    }))
                  }
                  placeholder="e.g. Cordless Drill"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-icon"
                  className="text-sm font-medium text-foreground"
                >
                  Icon
                </label>
                <Input
                  id="inventory-item-icon"
                  value={itemForm.icon}
                  onChange={(event) =>
                    setItemForm((previous) => ({
                      ...previous,
                      icon: event.target.value,
                    }))
                  }
                  placeholder="🔌"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-category"
                  className="text-sm font-medium text-foreground"
                >
                  Category
                </label>
                <Select
                  value={itemForm.categoryId}
                  onValueChange={(value) =>
                    setItemForm((previous) => ({
                      ...previous,
                      categoryId: value,
                    }))
                  }
                >
                  <SelectTrigger id="inventory-item-category" className="w-full">
                    <SelectValue placeholder="Choose a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((category) => (
                      <SelectItem key={category.id} value={category.id}>
                        <span className="inline-flex items-center gap-1.5">
                          <InventoryIcon
                            icon={category.icon || "box"}
                            className="size-3.5 text-primary"
                            strokeWidth={1.8}
                          />
                          {category.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-shelf"
                  className="text-sm font-medium text-foreground"
                >
                  Shelf label
                </label>
                <Input
                  id="inventory-item-shelf"
                  value={itemForm.shelfLabel}
                  onChange={(event) =>
                    setItemForm((previous) => ({
                      ...previous,
                      shelfLabel: event.target.value,
                    }))
                  }
                  placeholder="e.g. Workbench · Top Shelf"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-slot"
                  className="text-sm font-medium text-foreground"
                >
                  Slot order
                </label>
                <Input
                  id="inventory-item-slot"
                  type="number"
                  step={1}
                  value={itemForm.slotOrder}
                  onChange={(event) =>
                    setItemForm((previous) => ({
                      ...previous,
                      slotOrder: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-quantity"
                  className="text-sm font-medium text-foreground"
                >
                  Quantity
                </label>
                <Input
                  id="inventory-item-quantity"
                  type="number"
                  min={1}
                  step={1}
                  value={itemForm.quantity}
                  onChange={(event) =>
                    setItemForm((previous) => ({
                      ...previous,
                      quantity: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-status"
                  className="text-sm font-medium text-foreground"
                >
                  Status
                </label>
                <Select
                  value={itemForm.status}
                  onValueChange={(value) =>
                    setItemForm((previous) => ({
                      ...previous,
                      status: (
                        STATUS_ORDER.includes(value as InventoryStatus)
                          ? value
                          : "available"
                      ) as InventoryStatus,
                    }))
                  }
                >
                  <SelectTrigger id="inventory-item-status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_ORDER.map((status) => (
                      <SelectItem key={status} value={status}>
                        {STATUS_META[status].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-space"
                  className="text-sm font-medium text-foreground"
                >
                  Space
                </label>
                <Select
                  value={itemForm.roomId}
                  onValueChange={(value) =>
                    setItemForm((previous) => ({
                      ...previous,
                      roomId: value,
                    }))
                  }
                >
                  <SelectTrigger id="inventory-item-space" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ROOM_VALUE}>
                      Shared / unassigned
                    </SelectItem>
                    {rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id}>
                        {room.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inventory-item-image"
                  className="text-sm font-medium text-foreground"
                >
                  Image URL
                </label>
                <Input
                  id="inventory-item-image"
                  value={itemForm.imageUrl}
                  onChange={(event) =>
                    setItemForm((previous) => ({
                      ...previous,
                      imageUrl: event.target.value,
                    }))
                  }
                  placeholder="Optional uploaded image URL"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-item-access"
                className="text-sm font-medium text-foreground"
              >
                Who can use it / Role required
              </label>
              <Input
                id="inventory-item-access"
                value={itemForm.accessRole}
                onChange={(event) =>
                  setItemForm((previous) => ({
                    ...previous,
                    accessRole: event.target.value,
                  }))
                }
                placeholder="e.g. Signed-in members, or ask a host first"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-item-prerequisites"
                className="text-sm font-medium text-foreground"
              >
                What you need / Prerequisites
              </label>
              <Textarea
                id="inventory-item-prerequisites"
                value={itemForm.prerequisites}
                onChange={(event) =>
                  setItemForm((previous) => ({
                    ...previous,
                    prerequisites: event.target.value,
                  }))
                }
                placeholder="Required training, safety gear, or materials"
                rows={2}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-item-setup"
                className="text-sm font-medium text-foreground"
              >
                How to set up & use
              </label>
              <Textarea
                id="inventory-item-setup"
                value={itemForm.setupNotes}
                onChange={(event) =>
                  setItemForm((previous) => ({
                    ...previous,
                    setupNotes: event.target.value,
                  }))
                }
                placeholder="Step-by-step setup and cleanup notes"
                rows={3}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-item-guide"
                className="text-sm font-medium text-foreground"
              >
                Linked wiki guide slug
              </label>
              <Input
                id="inventory-item-guide"
                value={itemForm.linkedPostSlug}
                onChange={(event) =>
                  setItemForm((previous) => ({
                    ...previous,
                    linkedPostSlug: event.target.value,
                  }))
                }
                placeholder="Optional, e.g. woodworking-basics"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inventory-item-description"
                className="text-sm font-medium text-foreground"
              >
                Description
              </label>
              <Textarea
                id="inventory-item-description"
                value={itemForm.description}
                onChange={(event) =>
                  setItemForm((previous) => ({
                    ...previous,
                    description: event.target.value,
                  }))
                }
                placeholder="What is this item and what is it used for?"
                rows={2}
              />
            </div>

            {itemError ? (
              <p className="text-sm text-destructive" role="alert">
                {itemError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setItemDialogOpen(false)}
                disabled={itemSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={itemSaving}>
                {itemSaving ? <Loader2 className="animate-spin" /> : null}
                {itemSaving
                  ? "Saving…"
                  : editingItem
                    ? "Save changes"
                    : "Add item"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete category confirmation */}
      <Dialog
        open={Boolean(deletingCategory)}
        onOpenChange={(open) => {
          if (!open && !deleteCategoryBusy) setDeletingCategory(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete category</DialogTitle>
            <DialogDescription>
              {deletingCategory
                ? `Delete "${deletingCategory.name}"? All items on its shelves will also be removed. This cannot be undone.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingCategory(null)}
              disabled={deleteCategoryBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDeleteCategory()}
              disabled={deleteCategoryBusy}
            >
              {deleteCategoryBusy ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Trash2 />
              )}
              {deleteCategoryBusy ? "Deleting…" : "Delete category"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete item confirmation */}
      <Dialog
        open={Boolean(deletingItem)}
        onOpenChange={(open) => {
          if (!open && !deleteItemBusy) setDeletingItem(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete item</DialogTitle>
            <DialogDescription>
              {deletingItem
                ? `Delete "${deletingItem.name}" from the shelf? This cannot be undone.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingItem(null)}
              disabled={deleteItemBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDeleteItem()}
              disabled={deleteItemBusy}
            >
              {deleteItemBusy ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {deleteItemBusy ? "Deleting…" : "Delete item"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
