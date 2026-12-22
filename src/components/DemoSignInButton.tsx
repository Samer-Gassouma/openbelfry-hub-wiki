"use client";

import { useState } from "react";

/** Starts a demo session through POST /api/auth/demo and opens the dashboard. */
export function DemoSignInButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startDemo() {
    if (pending) return;
    setPending(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;

      if (!response.ok) {
        setError(data?.message || "Demo session is not available.");
        setPending(false);
        return;
      }

      window.location.assign("/dashboard");
    } catch {
      setError("Could not reach the server. Is the dev server still running?");
      setPending(false);
    }
  }

  return (
    <div className="demo-action">
      <button
        type="button"
        className="btn btn-secondary btn-lg"
        onClick={startDemo}
        disabled={pending}
      >
        {pending ? (
          <>
            <span className="spinner" aria-hidden="true" />
            Starting demo…
          </>
        ) : (
          <>
            Try Demo Session
            <span className="btn-note">no account needed</span>
          </>
        )}
      </button>
      {error ? (
        <p className="inline-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
