"use client";

import { useEffect, useState } from "react";
import { Eye, X } from "lucide-react";

import type { HubRole } from "@/lib/types";
import { cn } from "@/lib/utils";

const DISMISSED_STORAGE_KEY = "hub-wiki:view-only-banner-dismissed";

interface MemberViewOnlyBannerProps {
  /** The signed-in user's hub role. Only members see the banner. */
  role?: HubRole | null;
  className?: string;
}

/**
 * Compact, dismissible notice for view-only members. Render it for signed-in
 * users and pass their hub role: `<MemberViewOnlyBanner role={session?.role} />`.
 */
export function MemberViewOnlyBanner({
  role,
  className,
}: MemberViewOnlyBannerProps) {
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      setDismissed(
        window.localStorage.getItem(DISMISSED_STORAGE_KEY) === "1",
      );
    } catch {
      // Storage can be unavailable (private mode); keep it dismissible per visit.
    }
    setReady(true);
  }, []);

  if (!ready || role !== "member" || dismissed) return null;

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_STORAGE_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
  }

  return (
    <div
      role="note"
      aria-label="View-only access notice"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-border bg-secondary/60 px-3.5 py-2.5 text-sm text-secondary-foreground shadow-xs",
        className,
      )}
    >
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-background text-primary">
        <Eye className="size-3.5" />
      </span>
      <p className="min-w-0 flex-1 leading-relaxed">
        You have{" "}
        <span className="font-medium text-foreground">view-only access</span> as
        a member. You can read everything in the wiki; an admin can grant editor
        permissions if you need to contribute.
      </p>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss view-only notice"
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
