"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  DoorOpen,
  ListChecks,
  Loader2,
  RefreshCw,
  Sparkles,
  Tags,
  Wand2,
} from "lucide-react";

import { formatDateTime } from "@/lib/hub-constants";
import { cn } from "@/lib/utils";

import { Button } from "./ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";

type CuratorState = "ready" | "pulling" | "fallback";

interface CuratorStatus {
  available: boolean;
  model: string;
  state: CuratorState;
  endpoint?: string;
  spacesCount: number;
  categoriesCount: number;
  actionsCount: number;
}

interface CuratorLog {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  targetName: string;
  reasoning: string;
  modelUsed: string;
  createdAt: string;
}

interface OrganizeChange {
  action: string;
  targetType: string;
  targetId?: string;
  targetName: string;
  reasoning: string;
}

interface OrganizeResult {
  summary: string;
  changes: OrganizeChange[];
  modelUsed: string;
  applied: boolean;
}

interface SpaceItem {
  id: string;
  name: string;
  zoneType: string;
  description: string;
  color: string;
}

interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  spaceId: string | null;
  color: string;
  icon: string;
}

const STATE_META: Record<
  CuratorState,
  { label: string; dot: string; pill: string; hint: string }
> = {
  ready: {
    label: "Ready",
    dot: "bg-emerald-500",
    pill: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    hint: "Local model is ready and filing posts into spaces and categories.",
  },
  pulling: {
    label: "Pulling",
    dot: "bg-glow animate-pulse",
    pill: "border-glow/50 bg-glow/15 text-terracotta",
    hint: "Pulling the local model in the background. Deterministic fallback classification is active meanwhile.",
  },
  fallback: {
    label: "Fallback",
    dot: "bg-muted-foreground",
    pill: "border-border bg-secondary text-muted-foreground",
    hint: "Local model is offline. Deterministic fallback classification is active.",
  },
};

const ACTION_LABELS: Record<string, string> = {
  create_space: "Created space",
  edit_space: "Edited space",
  create_category: "Created category",
  edit_category: "Edited category",
  merge_category: "Merged category",
  assign_post: "Filed post",
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action.replace(/[_-]+/g, " ");
}

export function CuratorDrawer() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<CuratorStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [taxonomyLoading, setTaxonomyLoading] = useState(false);

  const [logs, setLogs] = useState<CuratorLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const [applyChanges, setApplyChanges] = useState(true);
  const [organizing, setOrganizing] = useState(false);
  const [organizeError, setOrganizeError] = useState<string | null>(null);
  const [organizeResult, setOrganizeResult] = useState<OrganizeResult | null>(
    null,
  );

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/curator/status", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = (await response.json().catch(() => null)) as
        | CuratorStatus
        | null;
      if (!response.ok || !data) throw new Error("Status unavailable");
      setStatus(data);
      setStatusError(null);
    } catch (caught) {
      setStatusError(
        caught instanceof Error ? caught.message : "Could not reach the curator.",
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const response = await fetch("/api/curator/logs?limit=30", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) return;
      const data = (await response.json().catch(() => null)) as
        | { logs?: CuratorLog[] }
        | null;
      if (Array.isArray(data?.logs)) setLogs(data.logs);
    } catch {
      // Keep the last loaded log list.
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const loadTaxonomy = useCallback(async () => {
    setTaxonomyLoading(true);
    try {
      const [roomsResponse, categoriesResponse] = await Promise.all([
        fetch("/api/rooms", {
          cache: "no-store",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/categories", {
          cache: "no-store",
          headers: { Accept: "application/json" },
        }),
      ]);
      const roomsData = roomsResponse.ok
        ? ((await roomsResponse.json().catch(() => null)) as {
            rooms?: SpaceItem[];
          } | null)
        : null;
      const categoriesData = categoriesResponse.ok
        ? ((await categoriesResponse.json().catch(() => null)) as {
            categories?: CategoryItem[];
          } | null)
        : null;
      if (Array.isArray(roomsData?.rooms)) setSpaces(roomsData.rooms);
      if (Array.isArray(categoriesData?.categories)) {
        setCategories(categoriesData.categories);
      }
    } catch {
      // Keep the previous taxonomy snapshot.
    } finally {
      setTaxonomyLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setStatusLoading(true);
    void loadStatus();
    void loadLogs();
    void loadTaxonomy();
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, loadStatus, loadLogs, loadTaxonomy]);

  async function runOrganize() {
    if (organizing) return;
    setOrganizing(true);
    setOrganizeError(null);
    try {
      const response = await fetch("/api/curator/organize", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ apply: applyChanges }),
      });
      const data = (await response.json().catch(() => null)) as
        | (OrganizeResult & { message?: string })
        | null;
      if (!response.ok || !data) {
        throw new Error(data?.message || "Could not run the organization pass.");
      }
      setOrganizeResult({
        summary: data.summary ?? "",
        changes: Array.isArray(data.changes) ? data.changes : [],
        modelUsed: data.modelUsed ?? "",
        applied: Boolean(data.applied),
      });
      void loadStatus();
      void loadLogs();
      void loadTaxonomy();
    } catch (caught) {
      setOrganizeError(
        caught instanceof Error
          ? caught.message
          : "Could not run the organization pass.",
      );
    } finally {
      setOrganizing(false);
    }
  }

  const meta = status ? STATE_META[status.state] : null;
  const spaceNames = new Map(spaces.map((space) => [space.id, space.name]));

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 border-border bg-card/70 px-2 shadow-none hover:bg-secondary"
        onClick={() => setOpen(true)}
        aria-label="Open curator panel"
        title="Local AI Curator"
      >
        <Wand2 className="size-4 text-primary" aria-hidden="true" />
        <span className="hidden sm:inline">Curator</span>
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-md"
        >
          <SheetHeader className="border-b border-border px-5 py-4 pr-12">
            <SheetTitle className="flex items-center gap-2 font-serif-display text-lg">
              <Wand2 className="size-4 text-primary" aria-hidden="true" />
              Local AI Curator
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed">
              Keeps spaces and categories organized with the local model running
              on this server.
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {/* Model status */}
            <section
              aria-label="Local model status"
              className="rounded-2xl border border-border bg-card p-4 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Local model
                </h3>
                {statusLoading && !status ? (
                  <Loader2
                    className="size-3.5 animate-spin text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : null}
              </div>

              {statusError && !status ? (
                <div
                  className="mt-2 flex items-start gap-2 text-xs text-destructive"
                  role="alert"
                >
                  <AlertCircle
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{statusError}</span>
                </div>
              ) : status && meta ? (
                <>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 font-mono text-xs text-heading">
                      <Cpu className="size-3.5 text-primary" aria-hidden="true" />
                      {status.model}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
                        meta.pill,
                      )}
                    >
                      <span
                        className={cn("size-1.5 rounded-full", meta.dot)}
                        aria-hidden="true"
                      />
                      {meta.label}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    {meta.hint}
                  </p>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {[
                      { label: "Spaces", value: status.spacesCount },
                      { label: "Categories", value: status.categoriesCount },
                      { label: "Actions", value: status.actionsCount },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="rounded-lg border border-border bg-background px-2.5 py-2 text-center"
                      >
                        <p className="font-serif-display text-lg leading-none text-heading tabular-nums">
                          {stat.value}
                        </p>
                        <p className="mt-1 text-[10px] tracking-wide text-muted-foreground uppercase">
                          {stat.label}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="mt-2.5 space-y-2" aria-hidden="true">
                  <div className="h-6 w-40 animate-pulse rounded-full bg-secondary" />
                  <div className="h-4 w-full animate-pulse rounded bg-secondary" />
                </div>
              )}

              {statusError && status ? (
                <p className="mt-2 text-[11px] text-destructive">{statusError}</p>
              ) : null}
            </section>

            {/* Organization pass */}
            <section
              aria-label="Organization pass"
              className="rounded-2xl border border-border bg-card p-4 shadow-sm"
            >
              <div className="flex items-start gap-3">
                <span
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-glow/20 text-terracotta"
                  aria-hidden="true"
                >
                  <ListChecks className="size-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-serif-display text-base leading-snug">
                    Organization Pass
                  </h3>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    Audit spaces and categories, merge duplicates, refine
                    descriptions, and file uncategorized posts.
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={applyChanges}
                    onChange={(event) => setApplyChanges(event.target.checked)}
                    className="size-4 rounded border-border accent-[color:var(--primary)]"
                  />
                  Apply changes
                </label>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void runOrganize()}
                  disabled={organizing}
                >
                  {organizing ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="size-3.5" aria-hidden="true" />
                  )}
                  {organizing ? "Organizing…" : "Run Organization Pass"}
                </Button>
              </div>

              {organizeError ? (
                <p className="mt-3 text-xs text-destructive" role="alert">
                  {organizeError}
                </p>
              ) : null}

              {organizeResult ? (
                <div className="mt-3 space-y-2 rounded-lg border border-border bg-background p-3">
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-heading">
                        {organizeResult.summary}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {organizeResult.applied
                          ? "Changes applied"
                          : organizeResult.changes.length > 0
                            ? "Preview only — changes not applied"
                            : "No changes needed"}
                        {organizeResult.modelUsed
                          ? ` · ${organizeResult.modelUsed}`
                          : ""}
                      </p>
                    </div>
                  </div>
                  {organizeResult.changes.length > 0 ? (
                    <ul className="space-y-1.5 border-t border-border pt-2">
                      {organizeResult.changes.slice(0, 8).map((change, index) => (
                        <li
                          key={`${change.targetId ?? change.targetName}-${index}`}
                          className="text-[11px] leading-relaxed text-muted-foreground"
                        >
                          <span className="font-medium text-heading">
                            {actionLabel(change.action)}
                          </span>{" "}
                          {change.targetName}
                          {change.reasoning ? (
                            <span className="block">{change.reasoning}</span>
                          ) : null}
                        </li>
                      ))}
                      {organizeResult.changes.length > 8 ? (
                        <li className="text-[11px] text-muted-foreground">
                          +{organizeResult.changes.length - 8} more
                        </li>
                      ) : null}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* Spaces & categories overview */}
            <section aria-label="Spaces and categories" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Spaces &amp; Categories
                </h3>
                <button
                  type="button"
                  onClick={() => void loadTaxonomy()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label="Refresh spaces and categories"
                >
                  <RefreshCw
                    className={cn("size-3", taxonomyLoading && "animate-spin")}
                    aria-hidden="true"
                  />
                  Refresh
                </button>
              </div>

              <div className="rounded-xl border border-border bg-card p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  <DoorOpen className="size-3.5" aria-hidden="true" />
                  Spaces
                  <span className="ml-auto font-normal normal-case tabular-nums">
                    {spaces.length}
                  </span>
                </p>
                {taxonomyLoading && spaces.length === 0 ? (
                  <div className="mt-2 space-y-1.5" aria-hidden="true">
                    <div className="h-4 animate-pulse rounded bg-secondary" />
                    <div className="h-4 w-2/3 animate-pulse rounded bg-secondary" />
                  </div>
                ) : spaces.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No spaces yet.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {spaces.map((space) => (
                      <li
                        key={space.id}
                        className="flex items-center justify-between gap-2 text-xs"
                        title={space.description || space.name}
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <span
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: space.color || "var(--sage)" }}
                            aria-hidden="true"
                          />
                          <span className="truncate text-heading">
                            {space.name}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10px] text-muted-foreground capitalize">
                          {space.zoneType || "indoor"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-border bg-card p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  <Tags className="size-3.5" aria-hidden="true" />
                  Categories
                  <span className="ml-auto font-normal normal-case tabular-nums">
                    {categories.length}
                  </span>
                </p>
                {taxonomyLoading && categories.length === 0 ? (
                  <div className="mt-2 space-y-1.5" aria-hidden="true">
                    <div className="h-4 animate-pulse rounded bg-secondary" />
                    <div className="h-4 w-2/3 animate-pulse rounded bg-secondary" />
                  </div>
                ) : categories.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No categories yet.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {categories.map((category) => (
                      <li
                        key={category.id}
                        className="flex items-start gap-2 text-xs"
                      >
                        <span
                          className="mt-1 size-2 shrink-0 rounded-full"
                          style={{
                            backgroundColor: category.color || "var(--sage)",
                          }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-heading">
                              {category.name}
                            </span>
                            {category.spaceId &&
                            spaceNames.get(category.spaceId) ? (
                              <span className="shrink-0 truncate text-[10px] text-muted-foreground">
                                {spaceNames.get(category.spaceId)}
                              </span>
                            ) : null}
                          </div>
                          {category.description ? (
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                              {category.description}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Recent action log */}
            <section aria-label="Recent curator actions" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Recent Curator Actions
                </h3>
                <button
                  type="button"
                  onClick={() => void loadLogs()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label="Refresh curator action log"
                >
                  <RefreshCw
                    className={cn("size-3", logsLoading && "animate-spin")}
                    aria-hidden="true"
                  />
                  Refresh
                </button>
              </div>

              {logsLoading && logs.length === 0 ? (
                <div className="space-y-1.5" aria-hidden="true">
                  <div className="h-14 animate-pulse rounded-xl bg-secondary" />
                  <div className="h-14 animate-pulse rounded-xl bg-secondary" />
                </div>
              ) : logs.length === 0 ? (
                <p className="rounded-xl border border-border bg-card px-3 py-4 text-xs text-muted-foreground">
                  No curator actions yet. Publish a post or run an organization
                  pass to see changes logged here.
                </p>
              ) : (
                <ul className="space-y-2">
                  {logs.slice(0, 20).map((log) => (
                    <li
                      key={log.id}
                      className="rounded-xl border border-border bg-background p-3"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-muted-foreground">
                          {actionLabel(log.action)}
                        </span>
                        <span className="min-w-0 truncate text-xs font-medium text-heading">
                          {log.targetName}
                        </span>
                      </div>
                      {log.reasoning ? (
                        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                          {log.reasoning}
                        </p>
                      ) : null}
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground/90">
                        <span className="font-mono">{log.modelUsed}</span>
                        <span className="tabular-nums">
                          {formatDateTime(log.createdAt)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
