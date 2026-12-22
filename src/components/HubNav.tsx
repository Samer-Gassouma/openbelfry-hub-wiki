"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

import { displayNameForUser, roleClass } from "@/lib/hub-constants";

import { DemoRoleButtons } from "./DemoRoleButtons";
import { notifySessionChange, useHubSession } from "./useHubSession";

const NAV_LINKS = [
  { href: "/", label: "Explore Hub" },
  { href: "/create", label: "Create / Video Wiki" },
  { href: "/rooms", label: "Rooms & 3D Scan" },
];

export function HubNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { session, loading } = useHubSession();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const user = session?.user ?? null;
  const authenticated = Boolean(session?.authenticated && user);

  function isActive(href: string): boolean {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        setSignOutError("Sign out failed.");
        setSigningOut(false);
        return;
      }
      notifySessionChange();
      router.refresh();
      setSigningOut(false);
    } catch {
      setSignOutError("Could not reach the server.");
      setSigningOut(false);
    }
  }

  const displayName = displayNameForUser(user);
  const initial = displayName.slice(0, 1).toUpperCase() || "?";

  return (
    <header className="hub-nav">
      <div className="hub-nav-inner">
        <Link href="/" className="hub-brand" aria-label="OpenBelfry Hub Wiki home">
          <span className="hub-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 20h16" />
              <path d="M6.5 20V8.5L12 4l5.5 4.5V20" />
              <path d="M9.5 20v-5h5v5" />
              <path d="M12 1.5v2.2" />
              <circle cx="12" cy="1.2" r="0.9" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span className="hub-brand-text">
            <span className="hub-brand-name">OpenBelfry Hub Wiki</span>
            <span className="hub-brand-sub">spatial community knowledge</span>
          </span>
        </Link>

        <nav className="hub-nav-links" aria-label="Primary">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`hub-nav-link${isActive(link.href) ? " is-active" : ""}`}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hub-auth">
          {loading && !session ? (
            <span className="hub-auth-loading">
              <span className="spinner" aria-hidden="true" />
              Checking session…
            </span>
          ) : authenticated && session && user ? (
            <>
              <div className="hub-user-chip" title={user.npub}>
                <span className="hub-avatar" aria-hidden="true">
                  {initial}
                </span>
                <span className="hub-user-meta">
                  <span className="hub-user-name">{displayName}</span>
                  <span className="hub-user-sub">
                    {user.email || user.nip05 || `${user.npub.slice(0, 18)}…`}
                  </span>
                </span>
                <span className={`role-badge ${roleClass(session.role)}`}>{session.role}</span>
                {user.authMode === "demo" ? <span className="demo-tag">demo</span> : null}
              </div>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => void signOut()}
                disabled={signingOut}
              >
                {signingOut ? <span className="spinner" aria-hidden="true" /> : null}
                Sign Out
              </button>
              {signOutError ? (
                <span className="inline-error hub-auth-error" role="alert">
                  {signOutError}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <a href="/api/auth/login" className="btn btn-primary btn-sm">
                Sign in with Belfry
              </a>
              {session?.demoEnabled ? (
                <div className="hub-demo-group">
                  <span className="hub-demo-label">Demo</span>
                  <DemoRoleButtons roles={["member", "host", "admin"]} onDone={() => router.refresh()} />
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </header>
  );
}
