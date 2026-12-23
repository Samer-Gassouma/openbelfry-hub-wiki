"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Eye,
  Globe,
  KeyRound,
  Loader2,
  Mail,
  PenLine,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";

import type { HubRole, HubUser } from "@/lib/types";
import { cn } from "@/lib/utils";

import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./ui/card";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

type AssignableRole = "admin" | "editor" | "member";
type RoleFilter = "all" | AssignableRole | "pending";

type LoadState =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "denied"; status: number }
  | { kind: "error"; message: string };

interface Feedback {
  tone: "success" | "error";
  message: string;
}

interface UsersResponse {
  users?: HubUser[];
  message?: string;
}

interface UserResponse {
  user?: HubUser;
  message?: string;
}

const ROLE_OPTIONS: Array<{ value: AssignableRole; label: string }> = [
  { value: "admin", label: "Admin" },
  { value: "editor", label: "Editor" },
  { value: "member", label: "Member (View-only)" },
];

const ROLE_FILTERS: Array<{ value: RoleFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "admin", label: "Admins" },
  { value: "editor", label: "Editors" },
  { value: "member", label: "Members" },
  { value: "pending", label: "Pending" },
];

const PROVIDER_META: Record<
  string,
  { label: string; icon: typeof Globe; className: string }
> = {
  supabase_google: {
    label: "Google",
    icon: Globe,
    className:
      "border-sky-600/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  supabase_email: {
    label: "Email",
    icon: Mail,
    className: "border-border bg-secondary text-secondary-foreground",
  },
  belfry_oidc: {
    label: "Belfry OIDC",
    icon: KeyRound,
    className:
      "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  demo: {
    label: "Demo",
    icon: Sparkles,
    className:
      "border-amber-600/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
};

function roleLabelFor(role: HubRole): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "editor":
      return "Editor";
    case "member":
      return "Member (View-only)";
    case "host":
      return "Host";
    case "viewer":
      return "Viewer";
    default:
      return "Member";
  }
}

function providerMeta(provider: string) {
  const known = PROVIDER_META[provider];
  if (known) return known;
  const label = provider
    ? provider
        .replace(/[_-]+/g, " ")
        .replace(/\b\w/g, (character) => character.toUpperCase())
    : "Unknown";
  return {
    label,
    icon: Globe,
    className: "border-border bg-background text-muted-foreground",
  };
}

function initialsFor(name: string, email: string | null): string {
  const source = name.trim() || email?.trim() || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never";
  const diffMs = Math.max(0, Date.now() - date.getTime());
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function formatLocalTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  tone: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {label}
        </span>
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full",
            tone,
          )}
        >
          <Icon className="size-3.5" />
        </span>
      </div>
      <p className="mt-2 font-serif-display text-2xl leading-none text-heading tabular-nums">
        {value}
      </p>
    </div>
  );
}

function ProviderBadge({ provider }: { provider: string }) {
  const meta = providerMeta(provider);
  const Icon = meta.icon;
  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 font-normal", meta.className)}
    >
      <Icon />
      {meta.label}
    </Badge>
  );
}

function RoleSelect({
  user,
  saving,
  onChange,
}: {
  user: HubUser;
  saving: boolean;
  onChange: (role: AssignableRole) => void;
}) {
  const assignable = ROLE_OPTIONS.some((option) => option.value === user.role);
  return (
    <Select
      value={user.role}
      onValueChange={(value) => onChange(value as AssignableRole)}
      disabled={saving}
    >
      <SelectTrigger
        size="sm"
        className="w-full min-w-0 bg-background sm:w-[196px]"
        aria-label={`Role for ${user.name || user.email || "user"}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!assignable ? (
          <SelectItem value={user.role} disabled>
            {roleLabelFor(user.role)} (current)
          </SelectItem>
        ) : null}
        {ROLE_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ApprovalToggle({
  user,
  saving,
  onToggle,
}: {
  user: HubUser;
  saving: boolean;
  onToggle: () => void;
}) {
  const name = user.name || user.email || "this user";
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={saving}
      aria-pressed={user.approved}
      aria-label={
        user.approved ? `Revoke approval for ${name}` : `Approve ${name}`
      }
      onClick={onToggle}
      className={cn(
        "h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium shadow-none",
        user.approved
          ? "border-transparent bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
          : "border-transparent bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25",
      )}
    >
      {saving ? (
        <Loader2 className="size-3 animate-spin" />
      ) : user.approved ? (
        <Check className="size-3" />
      ) : (
        <Clock className="size-3" />
      )}
      {user.approved ? "Approved" : "Pending"}
    </Button>
  );
}

function LoadingState() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading users">
      <div className="space-y-2">
        <div className="h-3 w-16 animate-pulse rounded bg-muted" />
        <div className="h-8 w-56 animate-pulse rounded bg-muted" />
        <div className="h-3 w-80 max-w-full animate-pulse rounded bg-muted" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            className="h-[86px] animate-pulse rounded-xl border border-border bg-card"
          />
        ))}
      </div>
      <div className="h-[420px] animate-pulse rounded-xl border border-border bg-card" />
    </div>
  );
}

function AccessDeniedCard({ status }: { status: number }) {
  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <Card className="w-full max-w-md text-center">
        <CardHeader className="items-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-secondary text-primary">
            <ShieldCheck className="size-6" />
          </span>
          <CardTitle className="font-serif-display text-2xl">
            Admin access required
          </CardTitle>
          <CardDescription>
            {status === 401
              ? "Sign in with an admin account to manage hub users."
              : "Your account doesn’t have admin permissions. Ask a hub admin to upgrade your role."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col justify-center gap-2 sm:flex-row">
          <Button asChild>
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Back to wiki</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function LoadErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <Card className="w-full max-w-md text-center">
        <CardHeader className="items-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertCircle className="size-6" />
          </span>
          <CardTitle className="font-serif-display text-2xl">
            Couldn’t load users
          </CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col justify-center gap-2 sm:flex-row">
          <Button type="button" onClick={onRetry}>
            <RefreshCw />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Back to wiki</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Admin roster for /admin/users: lists hub users, summarizes roles, and lets
 * admins change roles and approval inline through the admin API.
 */
export function AdminUsersClient() {
  const [users, setUsers] = useState<HubUser[]>([]);
  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [savingById, setSavingById] = useState<Record<string, boolean>>({});
  const [feedbackById, setFeedbackById] = useState<Record<string, Feedback>>(
    {},
  );

  const loadUsers = useCallback(async () => {
    setLoadState({ kind: "loading" });
    try {
      const response = await fetch("/api/admin/users", {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) {
        setUsers([]);
        setLoadState({ kind: "denied", status: response.status });
        return;
      }
      const data = (await response
        .json()
        .catch(() => null)) as UsersResponse | null;
      if (!response.ok) {
        setLoadState({
          kind: "error",
          message: data?.message ?? "The server returned an unexpected error.",
        });
        return;
      }
      setUsers(Array.isArray(data?.users) ? data.users : []);
      setLoadState({ kind: "ready" });
    } catch {
      setLoadState({ kind: "error", message: "Could not reach the server." });
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const stats = useMemo(() => {
    return {
      total: users.length,
      admins: users.filter((user) => user.role === "admin").length,
      editors: users.filter((user) => user.role === "editor").length,
      members: users.filter((user) => user.role === "member").length,
      pending: users.filter((user) => !user.approved).length,
    };
  }, [users]);

  const filterCounts: Record<RoleFilter, number> = {
    all: stats.total,
    admin: stats.admins,
    editor: stats.editors,
    member: stats.members,
    pending: stats.pending,
  };

  const filteredUsers = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return users.filter((user) => {
      if (roleFilter === "pending" && user.approved) return false;
      if (
        (roleFilter === "admin" ||
          roleFilter === "editor" ||
          roleFilter === "member") &&
        user.role !== roleFilter
      ) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        user.name.toLowerCase().includes(normalizedQuery) ||
        (user.email ?? "").toLowerCase().includes(normalizedQuery)
      );
    });
  }, [users, query, roleFilter]);

  async function updateUser(
    id: string,
    patch: { role?: AssignableRole; approved?: boolean },
  ) {
    setSavingById((previous) => ({ ...previous, [id]: true }));
    setFeedbackById((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
    try {
      const response = await fetch(
        `/api/admin/users/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(patch),
        },
      );
      const data = (await response
        .json()
        .catch(() => null)) as UserResponse | null;
      if (!response.ok || !data?.user) {
        setFeedbackById((previous) => ({
          ...previous,
          [id]: {
            tone: "error",
            message:
              data?.message ??
              (response.status === 401 || response.status === 403
                ? "Admin access required."
                : "Update failed. Please try again."),
          },
        }));
        return;
      }
      const updated = data.user;
      setUsers((previous) =>
        previous.map((user) => (user.id === updated.id ? updated : user)),
      );
      setFeedbackById((previous) => ({
        ...previous,
        [id]: {
          tone: "success",
          message: patch.role !== undefined ? "Role saved." : "Approval saved.",
        },
      }));
    } catch {
      setFeedbackById((previous) => ({
        ...previous,
        [id]: { tone: "error", message: "Could not reach the server." },
      }));
    } finally {
      setSavingById((previous) => ({ ...previous, [id]: false }));
    }
  }

  function resetFilters() {
    setQuery("");
    setRoleFilter("all");
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-3.5 sm:gap-3 sm:px-6">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 text-sm font-semibold text-heading no-underline transition-colors hover:text-primary"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/valley-logo.png"
              alt="Valley of the Commons"
              className="size-7 shrink-0 rounded-md object-contain"
            />
            <span className="hidden items-center gap-1.5 whitespace-nowrap sm:flex">
              <span className="font-serif-display text-base tracking-tight">
                Valley of the Commons
              </span>
              <span className="rounded-full border border-border bg-sidebar px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Wiki
              </span>
            </span>
            <span className="font-serif-display text-base sm:hidden">
              Commons Hub
            </span>
          </Link>
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href="/">
              <ArrowLeft />
              Back to wiki
            </Link>
          </Button>
        </div>
      </header>

      <main
        id="main"
        className="mx-auto w-full max-w-6xl px-3.5 py-6 sm:px-6 sm:py-8 lg:px-8"
      >
        {loadState.kind === "loading" ? (
          <LoadingState />
        ) : loadState.kind === "denied" ? (
          <AccessDeniedCard status={loadState.status} />
        ) : loadState.kind === "error" ? (
          <LoadErrorCard
            message={loadState.message}
            onRetry={() => void loadUsers()}
          />
        ) : (
          <>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Admin
                </p>
                <h1 className="font-serif-display text-2xl leading-tight text-heading sm:text-3xl">
                  User Management
                </h1>
                <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                  Approve new members, grant editor access, and keep the hub
                  roster tidy.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadUsers()}
                className="min-h-[40px] w-full sm:min-h-0 sm:w-auto"
              >
                <RefreshCw />
                Refresh
              </Button>
            </div>

            <div className="mt-6 space-y-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                <StatCard
                  icon={Users}
                  label="Total Users"
                  value={stats.total}
                  tone="bg-secondary text-primary"
                />
                <StatCard
                  icon={ShieldCheck}
                  label="Admins"
                  value={stats.admins}
                  tone="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                />
                <StatCard
                  icon={PenLine}
                  label="Editors"
                  value={stats.editors}
                  tone="bg-sky-500/10 text-sky-700 dark:text-sky-300"
                />
                <StatCard
                  icon={Eye}
                  label="View-Only Members"
                  value={stats.members}
                  tone="bg-secondary text-secondary-foreground"
                />
                <StatCard
                  icon={Clock}
                  label="Pending Approval"
                  value={stats.pending}
                  tone="bg-amber-500/10 text-amber-700 dark:text-amber-300"
                />
              </div>

              <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search by name or email…"
                    aria-label="Search users"
                    className="h-9 bg-background pl-9"
                  />
                </div>
                <div
                  className="no-scrollbar flex max-w-full flex-nowrap gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0"
                  role="group"
                  aria-label="Filter users by role"
                >
                  {ROLE_FILTERS.map((filter) => {
                    const active = roleFilter === filter.value;
                    return (
                      <button
                        key={filter.value}
                        type="button"
                        onClick={() => setRoleFilter(filter.value)}
                        aria-pressed={active}
                        className={cn(
                          "inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors sm:min-h-0",
                          active
                            ? "border-transparent bg-primary text-primary-foreground"
                            : "border-border bg-background text-muted-foreground hover:bg-secondary hover:text-secondary-foreground",
                        )}
                      >
                        {filter.label}
                        <span className="tabular-nums opacity-70">
                          {filterCounts[filter.value]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Users className="size-4 text-muted-foreground" />
                    <h2 className="text-sm font-semibold text-heading">
                      Members
                    </h2>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Showing {filteredUsers.length} of {users.length}
                  </p>
                </div>

                <ul className="divide-y divide-border md:hidden" aria-label="Members">
                  {filteredUsers.length === 0 ? (
                    <li className="px-4 py-12 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <span className="flex size-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                          <Users className="size-5" />
                        </span>
                        <p className="text-sm font-medium text-foreground">
                          {users.length === 0
                            ? "No hub users yet"
                            : "No users match your filters"}
                        </p>
                        <p className="max-w-sm text-xs text-muted-foreground">
                          {users.length === 0
                            ? "Members appear here after their first sign-in."
                            : "Try a different search term or role filter."}
                        </p>
                        {users.length > 0 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={resetFilters}
                          >
                            Clear filters
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ) : (
                    filteredUsers.map((user) => {
                      const saving = Boolean(savingById[user.id]);
                      const feedback = feedbackById[user.id];
                      return (
                        <li key={user.id} className="min-w-0 space-y-3 p-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar className="size-10 shrink-0 border border-border/60">
                              {user.avatarUrl ? (
                                <AvatarImage src={user.avatarUrl} alt="" />
                              ) : null}
                              <AvatarFallback className="bg-secondary text-xs">
                                {initialsFor(user.name, user.email)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-foreground">
                                {user.name || "Unnamed member"}
                              </p>
                              <p className="truncate text-xs text-muted-foreground">
                                {user.email || "No email on file"}
                              </p>
                            </div>
                            <ProviderBadge provider={user.authProvider} />
                          </div>
                          <div className="flex min-w-0 items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <RoleSelect
                                user={user}
                                saving={saving}
                                onChange={(role) =>
                                  void updateUser(user.id, { role })
                                }
                              />
                            </div>
                            <ApprovalToggle
                              user={user}
                              saving={saving}
                              onToggle={() =>
                                void updateUser(user.id, {
                                  approved: !user.approved,
                                })
                              }
                            />
                          </div>
                          {feedback ? (
                            <p
                              role="status"
                              className={cn(
                                "text-[11px] leading-snug break-words",
                                feedback.tone === "error"
                                  ? "text-destructive"
                                  : "text-emerald-700 dark:text-emerald-300",
                              )}
                            >
                              {feedback.message}
                            </p>
                          ) : null}
                          <p className="text-[11px] text-muted-foreground">
                            Last seen{" "}
                            <time
                              dateTime={user.lastSeenAt}
                              title={formatLocalTimestamp(user.lastSeenAt)}
                            >
                              {formatRelativeTime(user.lastSeenAt)}
                            </time>
                          </p>
                        </li>
                      );
                    })
                  )}
                </ul>

                <div className="no-scrollbar hidden w-full max-w-full overflow-x-auto md:block">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-border bg-sidebar/70 text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                        <th scope="col" className="px-4 py-3 font-semibold">
                          User
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Provider
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Role
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Status
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          Last Seen
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-14 text-center">
                            <div className="flex flex-col items-center gap-2">
                              <span className="flex size-10 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                                <Users className="size-5" />
                              </span>
                              <p className="text-sm font-medium text-foreground">
                                {users.length === 0
                                  ? "No hub users yet"
                                  : "No users match your filters"}
                              </p>
                              <p className="max-w-sm text-xs text-muted-foreground">
                                {users.length === 0
                                  ? "Members appear here after their first sign-in."
                                  : "Try a different search term or role filter."}
                              </p>
                              {users.length > 0 ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={resetFilters}
                                >
                                  Clear filters
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredUsers.map((user) => {
                          const saving = Boolean(savingById[user.id]);
                          const feedback = feedbackById[user.id];
                          return (
                            <tr
                              key={user.id}
                              className="align-middle transition-colors hover:bg-secondary/30"
                            >
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-3">
                                  <Avatar className="size-9 border border-border/60">
                                    {user.avatarUrl ? (
                                      <AvatarImage
                                        src={user.avatarUrl}
                                        alt=""
                                      />
                                    ) : null}
                                    <AvatarFallback className="bg-secondary text-xs">
                                      {initialsFor(user.name, user.email)}
                                    </AvatarFallback>
                                  </Avatar>
                                  <div className="min-w-0">
                                    <p className="truncate font-medium text-foreground">
                                      {user.name || "Unnamed member"}
                                    </p>
                                    <p className="truncate text-xs text-muted-foreground">
                                      {user.email || "No email on file"}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <ProviderBadge
                                  provider={user.authProvider}
                                />
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-col gap-1.5">
                                  <RoleSelect
                                    user={user}
                                    saving={saving}
                                    onChange={(role) =>
                                      void updateUser(user.id, { role })
                                    }
                                  />
                                  {feedback ? (
                                    <p
                                      role="status"
                                      className={cn(
                                        "max-w-[196px] text-[11px] leading-snug",
                                        feedback.tone === "error"
                                          ? "text-destructive"
                                          : "text-emerald-700 dark:text-emerald-300",
                                      )}
                                    >
                                      {feedback.message}
                                    </p>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <ApprovalToggle
                                  user={user}
                                  saving={saving}
                                  onToggle={() =>
                                    void updateUser(user.id, {
                                      approved: !user.approved,
                                    })
                                  }
                                />
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <time
                                  dateTime={user.lastSeenAt}
                                  title={formatLocalTimestamp(user.lastSeenAt)}
                                  className="text-xs text-muted-foreground"
                                >
                                  {formatRelativeTime(user.lastSeenAt)}
                                </time>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
