"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Search,
} from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import { displayNameForUser, roleLabel } from "@/lib/hub-constants";
import type { HubRole } from "@/lib/types";
import { cn } from "@/lib/utils";

import { SearchModal } from "./SearchModal";
import { SidebarNav } from "./SidebarNav";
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
  { role: "member", label: "Member" },
  { role: "host", label: "Host" },
  { role: "admin", label: "Admin" },
];

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

export function TopBar({ rooms, pages }: TopBarProps) {
  const router = useRouter();
  const { session, loading } = useHubSession();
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
    <header className="sticky top-0 z-30 h-14 border-b border-border bg-white">
      <div className="flex h-full items-center gap-2 px-3 sm:gap-3 sm:px-4">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 lg:hidden"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation"
        >
          <Menu />
        </Button>

        <Link
          href="/"
          className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm font-semibold text-foreground transition-colors hover:text-brand"
        >
          <BookOpen className="size-5 text-brand" aria-hidden="true" />
          <span className="whitespace-nowrap">Hub Wiki</span>
        </Link>

        <div className="flex min-w-0 flex-1 justify-center px-1 sm:px-4">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex h-9 w-full max-w-md items-center gap-2 rounded-md border border-border bg-[#f8f9fa] px-3 text-sm text-muted-foreground transition-colors hover:bg-secondary"
            aria-label="Search pages"
          >
            <Search className="size-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 truncate text-left">Search pages...</span>
            <kbd className="hidden h-5 items-center rounded border border-border bg-white px-1.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
              ⌘K
            </kbd>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {session?.canEdit ? (
            <Button asChild size="sm" className="px-2 sm:px-3">
              <Link href="/create" aria-label="New page">
                <Plus />
                <span className="hidden sm:inline">New page</span>
              </Link>
            </Button>
          ) : null}

          {loading && !session ? (
            <div
              className="h-8 w-24 animate-pulse rounded-md bg-muted"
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
                  className="h-8 gap-2 px-1.5 sm:px-2"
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
                    <Badge variant="secondary" className="hidden sm:inline-flex">
                      {roleLabel(role)}
                    </Badge>
                  ) : null}
                  <ChevronDown className="size-3.5 text-muted-foreground" />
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
                <Button type="button" variant="outline" size="sm">
                  <span className="hidden sm:inline">Sign in with Belfry</span>
                  <span className="sm:hidden">Sign in</span>
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem asChild>
                  <a href="/api/auth/login">
                    <LogIn />
                    Sign in with Belfry
                  </a>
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
            <Button asChild variant="outline" size="sm">
              <a href="/api/auth/login">
                <LogIn />
                <span className="hidden sm:inline">Sign in with Belfry</span>
                <span className="sm:hidden">Sign in</span>
              </a>
            </Button>
          )}
        </div>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="flex w-[280px] max-w-[85vw] flex-col gap-0 p-0">
          <SheetHeader className="h-14 shrink-0 justify-center border-b border-border px-4 py-0">
            <SheetTitle className="flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="size-4 text-brand" aria-hidden="true" />
              Hub Wiki
            </SheetTitle>
            <SheetDescription className="sr-only">
              Wiki navigation
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-hidden">
            <SidebarNav
              pages={pages}
              rooms={rooms}
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>

      <SearchModal open={searchOpen} onOpenChange={setSearchOpen} rooms={rooms} />
    </header>
  );
}
