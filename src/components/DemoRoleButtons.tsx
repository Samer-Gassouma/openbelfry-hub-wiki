"use client";

import { useState } from "react";

import type { HubRole } from "@/lib/types";

import { notifySessionChange } from "./useHubSession";

interface DemoRoleButtonsProps {
  roles?: HubRole[];
  onDone?: () => void;
  className?: string;
}

function roleLabel(role: HubRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** Compact local-testing buttons that call POST /api/auth/demo with a chosen role. */
export function DemoRoleButtons({
  roles = ["member", "host", "admin"],
  onDone,
  className,
}: DemoRoleButtonsProps) {
  const [pendingRole, setPendingRole] = useState<HubRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function startDemo(role: HubRole) {
    if (pendingRole) return;
    setPendingRole(role);
    setError(null);
    try {
      const response = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(data?.message || `Demo sign-in failed (${response.status}).`);
        setPendingRole(null);
        return;
      }
      notifySessionChange();
      onDone?.();
      setPendingRole(null);
    } catch {
      setError("Could not reach the server for a demo session.");
      setPendingRole(null);
    }
  }

  return (
    <div className={className ?? "demo-role-group"}>
      {roles.map((role) => (
        <button
          key={role}
          type="button"
          className="btn btn-quiet btn-sm demo-role-btn"
          onClick={() => void startDemo(role)}
          disabled={pendingRole !== null}
        >
          {pendingRole === role ? <span className="spinner" aria-hidden="true" /> : null}
          {roleLabel(role)}
        </button>
      ))}
      {error ? (
        <span className="inline-error demo-role-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
