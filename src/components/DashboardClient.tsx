"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { BrandMark } from "@/components/BrandMark";
import {
  DATASET_FIELDS,
  EXPORT_DATASETS,
  buildExportUrl,
  flattenSessionForExport,
  pickExportFields,
  toCsv,
  toJson,
} from "@/lib/export";
import type {
  BelfryPass,
  BelfrySession,
  ExportDataset,
  ExportFormat,
} from "@/lib/types";

interface DashboardClientProps {
  session: BelfrySession;
}

const BUNKER_MASK = `bunker://${"•".repeat(28)}`;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "B";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase() || "B";
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatTimestamp(seconds: number): string {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  const value = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date);
  return `${value} UTC`;
}

function passTone(state: string): "ok" | "warn" | "danger" | "muted" {
  const normalized = state.trim().toLowerCase();
  if (normalized === "active") return "ok";
  if (["pending", "awaiting", "processing", "unpaid"].includes(normalized)) return "warn";
  if (["revoked", "cancelled", "canceled", "failed"].includes(normalized)) return "danger";
  return "muted";
}

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : null;
  } catch {
    return null;
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

function CopyButton({
  label,
  copiedLabel = "Copied",
  copied,
  onCopy,
  ariaLabel,
}: {
  label: string;
  copiedLabel?: string;
  copied: boolean;
  onCopy: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      className={`btn btn-sm btn-quiet${copied ? " is-copied" : ""}`}
      onClick={onCopy}
      aria-label={ariaLabel}
    >
      {copied ? (
        <>
          <CheckIcon />
          {copiedLabel}
        </>
      ) : (
        <>
          <CopyIcon />
          {label}
        </>
      )}
    </button>
  );
}

export function DashboardClient({ session }: DashboardClientProps) {
  const [bunkerRevealed, setBunkerRevealed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const [dataset, setDataset] = useState<ExportDataset>("all");
  const [selectedFields, setSelectedFields] = useState<string[]>(() =>
    DATASET_FIELDS.all.map((field) => field.key),
  );
  const [previewFormat, setPreviewFormat] = useState<ExportFormat>("csv");

  const displayName =
    session.profile.displayName || session.profile.name || "Belfry member";
  const website = safeHttpUrl(session.profile.website);
  const activePasses = session.passes.filter(
    (pass) => pass.state.trim().toLowerCase() === "active",
  );
  const activePass = activePasses[0] ?? null;

  const datasetDefinition =
    EXPORT_DATASETS.find((entry) => entry.value === dataset) ?? EXPORT_DATASETS[0];
  const datasetKeys = useMemo(
    () => DATASET_FIELDS[dataset].map((field) => field.key),
    [dataset],
  );
  const selectedSet = useMemo(() => new Set(selectedFields), [selectedFields]);
  const allSelected = selectedFields.length === datasetKeys.length;

  const exportRows = useMemo(
    () => flattenSessionForExport(session, dataset),
    [session, dataset],
  );

  const preview = useMemo(() => {
    if (selectedFields.length === 0) return "";
    const projected = pickExportFields(exportRows, selectedFields);
    return previewFormat === "csv"
      ? toCsv(projected, selectedFields)
      : `${toJson(projected, true)}\n`;
  }, [exportRows, selectedFields, previewFormat]);

  const csvHref = buildExportUrl({
    dataset,
    format: "csv",
    fields: selectedFields,
  });
  const jsonHref = buildExportUrl({
    dataset,
    format: "json",
    fields: selectedFields,
  });
  const noFieldsSelected = selectedFields.length === 0;

  async function handleCopy(key: string, value: string) {
    const copied = await copyToClipboard(value);
    if (!copied) {
      setCopiedKey(null);
      setCopyError("Clipboard access was blocked. Select the value and copy it manually.");
      return;
    }
    setCopyError(null);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 1800);
  }

  function changeDataset(next: ExportDataset) {
    setDataset(next);
    setSelectedFields(DATASET_FIELDS[next].map((field) => field.key));
  }

  function toggleField(key: string) {
    setSelectedFields((current) => {
      if (current.includes(key)) {
        return current.filter((entry) => entry !== key);
      }
      return datasetKeys.filter((entry) => entry === key || current.includes(entry));
    });
  }

  function selectAllFields() {
    setSelectedFields([...datasetKeys]);
  }

  function clearFields() {
    setSelectedFields([]);
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
    } catch {
      // The redirect still clears the page state; cookies are cleared server-side when reachable.
    } finally {
      window.location.assign("/?signed_out=1");
    }
  }

  return (
    <div className="dash-shell">
      <header className="site-header dash-header">
        <BrandMark />
        <div className="dash-header-actions">
          <Link href="/" className="nav-link">
            Home
          </Link>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleSignOut}
            disabled={signingOut}
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </header>

      <main id="main" className="dash-main">
        <section className="dash-intro" aria-labelledby="dashboard-title">
          <div>
            <p className="eyebrow">Dashboard</p>
            <h1 id="dashboard-title">Your Belfry session</h1>
            <p className="lead-sm">
              Signed in with <strong>{session.discovery.name}</strong> via{" "}
              {session.mode === "demo" ? "a local demo session" : "Sign in with Belfry"}.
            </p>
          </div>
          <div className="session-meta">
            <span className={`badge badge-${session.mode}`}>
              <span className="badge-dot" aria-hidden="true" />
              {session.mode === "demo" ? "Demo session" : "Belfry sign-in"}
            </span>
            <span className="session-expiry">
              Session expires {formatTimestamp(session.exp)}
            </span>
          </div>
        </section>

        {copyError ? (
          <div className="banner banner-error banner-compact" role="alert">
            <span>{copyError}</span>
          </div>
        ) : null}

        <div className="overview-grid">
          <section className="panel identity-panel" aria-labelledby="identity-title">
            <div className="identity-head">
              <div className="avatar" aria-hidden="true">
                {initials(displayName)}
              </div>
              <div className="identity-title">
                <h2 id="identity-title">{displayName}</h2>
                <p className="identity-handle">
                  {session.nip05 ?? session.npub}
                </p>
              </div>
            </div>

            {session.profile.about ? (
              <p className="identity-about">{session.profile.about}</p>
            ) : null}

            <div className="badge-row" aria-label="Membership status">
              <span className={`badge ${session.member ? "badge-ok" : "badge-neutral"}`}>
                {session.member ? "Member" : "Member status not loaded"}
              </span>
              {session.steward ? <span className="badge badge-accent">Steward</span> : null}
              {activePass ? (
                <span className="badge badge-ok">Active pass · {activePass.tier ?? "Member"}</span>
              ) : (
                <span className="badge badge-neutral">No active pass</span>
              )}
            </div>

            <dl className="identity-list">
              <div className="identity-row">
                <dt>NIP-05</dt>
                <dd>
                  {session.nip05 ? (
                    <span className="mono value-text">{session.nip05}</span>
                  ) : (
                    <span className="muted">Not provided</span>
                  )}
                </dd>
              </div>
              <div className="identity-row">
                <dt>npub</dt>
                <dd className="value-with-action">
                  <code className="mono value-text break">{session.npub}</code>
                  <CopyButton
                    label="Copy"
                    copied={copiedKey === "npub"}
                    onCopy={() => handleCopy("npub", session.npub)}
                    ariaLabel="Copy npub"
                  />
                </dd>
              </div>
              <div className="identity-row">
                <dt>Hex pubkey</dt>
                <dd className="value-with-action">
                  <code className="mono value-text break">{session.pubkey}</code>
                  <CopyButton
                    label="Copy"
                    copied={copiedKey === "pubkey"}
                    onCopy={() => handleCopy("pubkey", session.pubkey)}
                    ariaLabel="Copy hex public key"
                  />
                </dd>
              </div>
              <div className="identity-row">
                <dt>Email</dt>
                <dd>
                  {session.email ? (
                    <span className="value-text">{session.email}</span>
                  ) : (
                    <span className="muted">Not provided</span>
                  )}
                </dd>
              </div>
              <div className="identity-row">
                <dt>Website</dt>
                <dd>
                  {website ? (
                    <a
                      className="text-link break"
                      href={website}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {website}
                    </a>
                  ) : (
                    <span className="muted">Not provided</span>
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel signer-panel" aria-labelledby="signer-title">
            <div className="panel-heading-row">
              <div>
                <p className="panel-kicker">Signer</p>
                <h2 id="signer-title">Bunker connection</h2>
              </div>
              <span
                className={`status-pill ${session.bunkerUrl ? "status-on" : "status-off"}`}
              >
                <span className="status-dot" aria-hidden="true" />
                {session.bunkerUrl ? "Connected" : "Not connected"}
              </span>
            </div>

            <p className="panel-copy">
              Belfry&apos;s token exchange returns a NIP-46 bunker URL tied to your
              account. It is sealed inside your session cookie and never included in
              exports.
            </p>

            {session.bunkerUrl ? (
              <>
                <div className="bunker-box" aria-live="polite">
                  <code className="bunker-value">
                    {bunkerRevealed ? session.bunkerUrl : BUNKER_MASK}
                  </code>
                </div>
                <div className="bunker-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => setBunkerRevealed((value) => !value)}
                    aria-pressed={bunkerRevealed}
                  >
                    {bunkerRevealed ? (
                      <>
                        <EyeOffIcon />
                        Hide
                      </>
                    ) : (
                      <>
                        <EyeIcon />
                        Reveal
                      </>
                    )}
                  </button>
                  <CopyButton
                    label="Copy URL"
                    copiedLabel="Copied URL"
                    copied={copiedKey === "bunker"}
                    onCopy={() => handleCopy("bunker", session.bunkerUrl ?? "")}
                    ariaLabel="Copy bunker connection URL"
                  />
                </div>
              </>
            ) : (
              <div className="bunker-box bunker-empty">
                No signer connection was returned for this session.
              </div>
            )}

            <p className="fine-print">
              {session.mode === "demo"
                ? "Demo credential for layout testing only — it does not open a real signer session."
                : "Treat this URL like a password. Stored in a signed, HttpOnly cookie."}
            </p>

            <div className="signer-foot">
              <span className="meta-label">API base</span>
              <code className="mono break">{session.discovery.api.base}</code>
            </div>
          </section>
        </div>

        <section className="panel passes-panel" aria-labelledby="passes-title">
          <div className="panel-heading-row">
            <div>
              <p className="panel-kicker">Membership</p>
              <h2 id="passes-title">Passes &amp; tiers</h2>
            </div>
            <div className="panel-meta">
              <span>{activePasses.length} active</span>
              <span aria-hidden="true">·</span>
              <span>
                {session.passes.length} total {session.passes.length === 1 ? "pass" : "passes"}
              </span>
            </div>
          </div>

          {session.passes.length > 0 ? (
            <div className="table-wrap" role="region" aria-label="Passes table" tabIndex={0}>
              <table className="pass-table">
                <thead>
                  <tr>
                    <th scope="col">Pass</th>
                    <th scope="col">Tier</th>
                    <th scope="col">Status</th>
                    <th scope="col">Start</th>
                    <th scope="col">End</th>
                    <th scope="col">Payment</th>
                    <th scope="col" className="num">
                      Tokens
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {session.passes.map((pass: BelfryPass, index: number) => {
                    const state = pass.state || "unknown";
                    return (
                      <tr key={`${pass.id}-${index}`}>
                        <td>
                          <code className="pass-id">#{pass.id}</code>
                        </td>
                        <td className="cell-strong">{pass.tier ?? "—"}</td>
                        <td>
                          <span className={`badge badge-${passTone(state)}`}>{state}</span>
                        </td>
                        <td>{formatDate(pass.date_start)}</td>
                        <td>{formatDate(pass.date_end)}</td>
                        <td>{pass.payment ?? "—"}</td>
                        <td className="num mono">{pass.tokens.toLocaleString("en-US")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                <PassIcon />
              </div>
              <div>
                <h3>No pass rows in this session</h3>
                <p>
                  Belfry&apos;s token exchange returns your identity and bunker
                  connection. Pass details come from <code>GET /api/v1/me</code>, which
                  requires a NIP-98 signed lookup through your NIP-46 signer. Start a
                  demo session to preview populated passes and exports.
                </p>
              </div>
            </div>
          )}
        </section>

        <section className="panel export-builder" id="export-panel" aria-labelledby="export-title">
          <div className="panel-heading-row export-head">
            <div>
              <p className="panel-kicker">1-click data export</p>
              <h2 id="export-title">Take your data with you</h2>
              <p className="panel-copy">
                Choose a dataset and fields. The preview and both downloads use the
                same formatter, so what you see is what you get.
              </p>
            </div>
            <div className="export-actions">
              {noFieldsSelected ? (
                <>
                  <button type="button" className="btn btn-primary" disabled>
                    <DownloadIcon />
                    Download CSV
                  </button>
                  <button type="button" className="btn btn-secondary" disabled>
                    <DownloadIcon />
                    Download JSON
                  </button>
                </>
              ) : (
                <>
                  <a className="btn btn-primary" href={csvHref} download>
                    <DownloadIcon />
                    Download CSV
                  </a>
                  <a className="btn btn-secondary" href={jsonHref} download>
                    <DownloadIcon />
                    Download JSON
                  </a>
                </>
              )}
            </div>
          </div>

          <div className="export-grid">
            <div className="export-controls">
              <div className="control-group">
                <span className="control-label" id="dataset-label">
                  Dataset
                </span>
                <div className="segmented" role="group" aria-labelledby="dataset-label">
                  {EXPORT_DATASETS.map((entry) => (
                    <button
                      key={entry.value}
                      type="button"
                      className={`segment${dataset === entry.value ? " is-active" : ""}`}
                      aria-pressed={dataset === entry.value}
                      onClick={() => changeDataset(entry.value)}
                    >
                      {entry.label}
                    </button>
                  ))}
                </div>
                <p className="control-hint">{datasetDefinition.description}</p>
              </div>

              <fieldset className="control-group fieldset">
                <legend className="control-label legend-row">
                  <span>
                    Fields{" "}
                    <span className="legend-count">
                      {selectedFields.length}/{datasetKeys.length}
                    </span>
                  </span>
                  <span className="field-tools">
                    <button
                      type="button"
                      className="link-btn"
                      onClick={selectAllFields}
                      disabled={allSelected}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={clearFields}
                      disabled={noFieldsSelected}
                    >
                      Clear
                    </button>
                  </span>
                </legend>

                <div className="field-grid">
                  {DATASET_FIELDS[dataset].map((field) => {
                    const checked = selectedSet.has(field.key);
                    return (
                      <label
                        key={field.key}
                        className={`field-chip${checked ? " is-checked" : ""}`}
                        title={field.hint}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleField(field.key)}
                        />
                        <span className="field-chip-text">
                          <span className="field-chip-label">{field.label}</span>
                          <code>{field.key}</code>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </div>

            <div className="export-preview">
              <div className="preview-head">
                <div className="preview-tabs" role="tablist" aria-label="Preview format">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewFormat === "csv"}
                    className={`preview-tab${previewFormat === "csv" ? " is-active" : ""}`}
                    onClick={() => setPreviewFormat("csv")}
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewFormat === "json"}
                    className={`preview-tab${previewFormat === "json" ? " is-active" : ""}`}
                    onClick={() => setPreviewFormat("json")}
                  >
                    JSON
                  </button>
                </div>
                <span className="preview-meta">
                  {exportRows.length} {exportRows.length === 1 ? "row" : "rows"} ·{" "}
                  {selectedFields.length}{" "}
                  {selectedFields.length === 1 ? "field" : "fields"} ·{" "}
                  {previewFormat.toUpperCase()}
                </span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => handleCopy("preview", preview)}
                  disabled={noFieldsSelected}
                >
                  {copiedKey === "preview" ? "Copied" : "Copy preview"}
                </button>
              </div>

              {noFieldsSelected ? (
                <div className="preview-empty">
                  Select at least one field to build your export.
                </div>
              ) : (
                <pre
                  className="code-preview"
                  tabIndex={0}
                  role="tabpanel"
                  aria-label={`${previewFormat.toUpperCase()} export preview`}
                >
                  <code>{preview}</code>
                </pre>
              )}

              {!noFieldsSelected ? (
                <div className="preview-foot">
                  <span className="meta-label">Download endpoint</span>
                  <code className="mono break">
                    GET {previewFormat === "csv" ? csvHref : jsonHref}
                  </code>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <footer className="dash-footer">
          <span>
            {session.mode === "demo"
              ? `Demo data for ${session.discovery.domain}`
              : `Signed in with ${session.discovery.domain}`}
          </span>
          <a className="link-btn" href="/api/auth/logout?redirect=belfry">
            Sign out &amp; end Belfry session
          </a>
        </footer>
      </main>
    </div>
  );
}

function CopyIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v7.5" />
      <path d="m4.75 7 3.25 3.25L11.25 7" />
      <path d="M2.5 12.5h11" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1.5 8s2.4-4.25 6.5-4.25S14.5 8 14.5 8s-2.4 4.25-6.5 4.25S1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="1.75" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 2l12 12" />
      <path d="M6.4 3.95A6.8 6.8 0 0 1 8 3.75c4.1 0 6.5 4.25 6.5 4.25a11.7 11.7 0 0 1-2.1 2.55" />
      <path d="M10.1 11.65A6.6 6.6 0 0 1 8 12.25C3.9 12.25 1.5 8 1.5 8a11.9 11.9 0 0 1 2.7-3.05" />
      <path d="M6.6 6.6a2 2 0 0 0 2.8 2.8" />
    </svg>
  );
}

function PassIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
      <path d="M2.5 8.5h15" />
      <path d="M6 12h3.5" />
    </svg>
  );
}
