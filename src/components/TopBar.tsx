"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Plus,
  Search,
  Sun,
  Users,
} from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { displayNameForUser, roleLabel } from "@/lib/hub-constants";
import type { HubRole } from "@/lib/types";
import { cn } from "@/lib/utils";

import { CuratorDrawer } from "./CuratorDrawer";
import { PostJobsBell } from "./PostJobsBell";
import { SearchModal } from "./SearchModal";
import { SidebarNav } from "./SidebarNav";
import { type Theme, useTheme } from "./ThemeProvider";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";
import { notifySessionChange, useHubSession } from "./useHubSession";

interface TopBarProps {
  rooms: Room[];
  pages: WikiPage[];
}

const DEMO_ROLES: Array<{ role: HubRole; label: string }> = [
  { role: "member", label: "Member (view-only)" },
  { role: "editor", label: "Editor" },
  { role: "host", label: "Host" },
  { role: "admin", label: "Admin" },
];

const THEME_OPTIONS: Array<{
  value: Theme;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

function ThemeMenu() {
  const { theme, setTheme } = useTheme();
  const current = THEME_OPTIONS.find((option) => option.value === theme);
  const CurrentIcon = current?.icon ?? Monitor;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-10 shrink-0 border-border bg-card/70 shadow-none hover:bg-secondary sm:size-8"
          aria-label={`Change theme (current: ${current?.label ?? "System"})`}
          title={`Theme: ${current?.label ?? "System"}`}
        >
          <span className="relative flex size-4 items-center justify-center">
            <AnimatePresence initial={false}>
              <motion.span
                key={theme}
                initial={{ opacity: 0, rotate: -60, scale: 0.7 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 60, scale: 0.7 }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                className="absolute inset-0 flex items-center justify-center"
              >
                <CurrentIcon className="size-4" />
              </motion.span>
            </AnimatePresence>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Theme
        </DropdownMenuLabel>
        {THEME_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = theme === option.value;
          return (
            <DropdownMenuItem
              key={option.value}
              onSelect={() => setTheme(option.value)}
              className={cn(active && "bg-secondary font-medium")}
            >
              <Icon />
              <span>{option.label}</span>
              {active ? <Check className="ml-auto text-brand" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TopBar({ rooms, pages }: TopBarProps) {
  const router = useRouter();
  const { session, loading, refresh } = useHubSession();
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [demoPending, setDemoPending] = useState<HubRole | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMenuOpen, setAuthMenuOpen] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  async function startDemo(role: HubRole) {
    if (demoPending) return;
    setDemoPending(role);
    setAuthError(null);
    try {
      const response = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        setAuthError(data?.message || "Demo session is not available.");
        return;
      }
      setAuthMenuOpen(false);
      notifySessionChange();
      router.refresh();
    } catch {
      setAuthError("Could not reach the server.");
    } finally {
      setDemoPending(null);
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setAuthError(null);
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        setAuthError("Sign out failed.");
        return;
      }
      setAuthMenuOpen(false);
      notifySessionChange();
      await refresh();
      router.push("/");
      router.refresh();
    } catch {
      setAuthError("Could not reach the server.");
    } finally {
      setSigningOut(false);
    }
  }

  const user = session?.user ?? null;
  const authenticated = Boolean(session?.authenticated && user);
  const displayName = displayNameForUser(user);
  const role = session?.role;

  return (
    <header className="sticky top-0 z-40 h-14 w-full max-w-full overflow-x-clip border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
      <div className="flex h-full min-w-0 max-w-full items-center gap-1.5 px-3 sm:gap-3 sm:px-4">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-10 shrink-0 lg:hidden"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation"
        >
          <Menu />
        </Button>

        <Link
          href="/"
          className="flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-lg px-1 py-1 text-sm font-semibold text-heading no-underline transition-colors hover:text-primary sm:min-w-0 sm:justify-start sm:px-1.5"
          aria-label="Valley of the Commons Wiki home"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/valley-logo.png"
            alt="Valley of the Commons"
            className="size-7 shrink-0 rounded-md object-contain"
          />
          <span className="hidden items-center gap-1.5 whitespace-nowrap sm:flex">
            <span className="font-serif-display text-base tracking-tight sm:text-[17px]">
              Valley of the Commons
            </span>
            <span className="rounded-full border border-border bg-sidebar px-1.5 py-0.5 font-sans text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
              Wiki
            </span>
          </span>
        </Link>

        <div className="flex min-w-0 flex-1 justify-center px-0.5 sm:px-4">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex h-10 w-full min-w-0 max-w-md items-center gap-2 rounded-lg border border-border bg-card/70 px-2.5 text-sm text-muted-foreground shadow-xs transition-colors hover:border-primary/30 hover:bg-secondary sm:h-9 sm:px-3"
            aria-label="Search posts"
          >
            <Search className="size-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 truncate text-left">
              <span className="sm:hidden">Search</span>
              <span className="hidden sm:inline">Search posts...</span>
            </span>
            <kbd className="hidden h-5 items-center rounded border border-border bg-background px-1.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
              ⌘K
            </kbd>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {session?.authenticated && session.canManageUsers ? (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="hidden min-h-10 border-primary/30 px-2 text-primary shadow-none sm:inline-flex sm:min-h-0 sm:px-3 lg:px-3"
            >
              <Link href="/admin/users" aria-label="Manage users" className="no-underline">
                <Users />
                <span className="hidden lg:inline">Users</span>
              </Link>
            </Button>
          ) : null}
          {session?.authenticated && session.canManageRooms ? (
            <span className="hidden sm:inline-flex">
              <CuratorDrawer />
            </span>
          ) : null}
          {session?.authenticated && session.canEdit ? (
            <span className="hidden sm:inline-flex">
              <PostJobsBell />
            </span>
          ) : null}

          {session?.authenticated && session.canEdit ? (
            <Button
              asChild
              size="sm"
              className="size-10 shrink-0 px-0 shadow-sm sm:size-auto sm:px-3"
            >
              <Link href="/create" aria-label="New post" className="no-underline">
                <Plus />
                <span className="hidden sm:inline">New post</span>
              </Link>
            </Button>
          ) : null}

          {loading && !session ? (
            <div
              className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-muted sm:h-8 sm:w-24 sm:rounded-md"
              aria-hidden="true"
            />
          ) : authenticated && session && user ? (
            <DropdownMenu
              open={authMenuOpen}
              onOpenChange={(open) => {
                setAuthMenuOpen(open);
                if (!open) setAuthError(null);
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="size-10 shrink-0 gap-1.5 px-0 sm:h-8 sm:w-auto sm:px-2"
                  aria-label={`Account menu for ${displayName}`}
                >
                  <Avatar className="size-7">
                    <AvatarFallback className="bg-secondary text-[11px]">
                      {initialsFor(displayName)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-[120px] truncate md:inline">
                    {displayName}
                  </span>
                  {role ? (
                    <Badge variant="secondary" className="hidden lg:inline-flex">
                      {roleLabel(role)}
                    </Badge>
                  ) : null}
                  <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="space-y-0.5">
                  <div className="truncate text-sm font-medium">{displayName}</div>
                  <div className="truncate text-xs font-normal text-muted-foreground">
                    {user.nip05 || user.email || user.npub}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {role ? (
                  <>
                    <DropdownMenuLabel className="flex items-center justify-between text-xs font-normal text-muted-foreground">
                      <span>Role</span>
                      <Badge variant="secondary">{roleLabel(role)}</Badge>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuItem asChild>
                  <Link href="/dashboard">
                    <LayoutDashboard />
                    Account &amp; passes
                  </Link>
                </DropdownMenuItem>
                {session.canManageUsers ? (
                  <DropdownMenuItem asChild>
                    <Link href="/admin/users">
                      <Users />
                      Manage users
                    </Link>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  variant="destructive"
                  disabled={signingOut}
                  onSelect={(event) => {
                    event.preventDefault();
                    void signOut();
                  }}
                >
                  <LogOut />
                  {signingOut ? "Signing out…" : "Sign out"}
                </DropdownMenuItem>
                {authError ? (
                  <DropdownMenuLabel className="text-xs font-normal text-destructive">
                    {authError}
                  </DropdownMenuLabel>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : session?.demoEnabled ? (
            <DropdownMenu
              open={authMenuOpen}
              onOpenChange={(open) => {
                setAuthMenuOpen(open);
                if (!open) setAuthError(null);
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 shrink-0 px-2.5 sm:h-8 sm:px-3"
                >
                  <span className="hidden sm:inline">Sign in with Belfry</span>
                  <span className="sm:hidden">Sign in</span>
                  <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                  <Link href="/login">
                    <LogIn />
                    Sign in
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Local demo
                </DropdownMenuLabel>
                {DEMO_ROLES.map((item) => (
                  <DropdownMenuItem
                    key={item.role}
                    disabled={demoPending !== null}
                    onSelect={(event) => {
                      event.preventDefault();
                      void startDemo(item.role);
                    }}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full bg-muted-foreground/50",
                        demoPending === item.role && "animate-pulse bg-brand",
                      )}
                      aria-hidden="true"
                    />
                    {demoPending === item.role ? "Starting…" : item.label}
                  </DropdownMenuItem>
                ))}
                {authError ? (
                  <DropdownMenuLabel className="text-xs font-normal text-destructive">
                    {authError}
                  </DropdownMenuLabel>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button asChild variant="outline" size="sm" className="h-10 shrink-0 px-2.5 sm:h-8 sm:px-3">
              <Link href="/login">
                <LogIn />
                <span>Sign in</span>
              </Link>
            </Button>
          )}

          <ThemeMenu />
        </div>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="flex w-[280px] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-x-hidden p-0 pb-[env(safe-area-inset-bottom)] [&>button.absolute]:top-2 [&>button.absolute]:right-2 [&>button.absolute]:inline-flex [&>button.absolute]:size-10 [&>button.absolute]:items-center [&>button.absolute]:justify-center [&>button.absolute]:rounded-full [&>button.absolute]:hover:bg-secondary"
        >
          <SheetHeader className="h-14 shrink-0 justify-center border-b border-border px-4 py-0 pr-12">
            <SheetTitle className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/valley-logo.png"
                alt=""
                className="size-6 shrink-0 rounded-md object-contain"
              />
              Valley of the Commons
              <span className="rounded-full border border-border bg-card px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                Wiki
              </span>
            </SheetTitle>
            <SheetDescription className="sr-only">
              Wiki navigation
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-hidden">
            <SidebarNav
              pages={pages}
              rooms={rooms}
              layoutId="sidebar-mobile-active-pill"
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>

      <SearchModal open={searchOpen} onOpenChange={setSearchOpen} rooms={rooms} />
    </header>
  );
}
