"use client";

import { useCallback, useEffect, useState } from "react";

import type { SessionResponse } from "@/lib/hub-constants";

export const SESSION_CHANGE_EVENT = "hub-session-change";

export function notifySessionChange(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_CHANGE_EVENT));
  }
}

export interface HubSessionState {
  session: SessionResponse | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** Fetches and shares the current Belfry session from GET /api/auth/session. */
export function useHubSession(): HubSessionState {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/auth/session", { cache: "no-store" });
      if (!response.ok) throw new Error(`Session request failed (${response.status})`);
      const data = (await response.json()) as SessionResponse;
      setSession(data);
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChanged = () => {
      void refresh();
    };
    window.addEventListener(SESSION_CHANGE_EVENT, onChanged);
    return () => {
      window.removeEventListener(SESSION_CHANGE_EVENT, onChanged);
    };
  }, [refresh]);

  return { session, loading, refresh };
}
