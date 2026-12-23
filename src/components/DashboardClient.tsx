"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Download, Eye, EyeOff } from "lucide-react";

import {
  DATASET_FIELDS,
  EXPORT_DATASETS,
  buildExportUrl,
  flattenSessionForExport,
  pickExportFields,
  toCsv,
  toJson,
} from "@/lib/export";
import { formatDate, formatDateTime } from "@/lib/hub-constants";
import type {
  BelfryPass,
  BelfrySession,
  ExportDataset,
  ExportFormat,
} from "@/lib/types";
import { cn } from "@/lib/utils";

import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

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

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : null;
  } catch {
    return null;
  }
}

function passToneClass(state: string): string {
  const normalized = state.trim().toLowerCase();
  if (normalized === "active") {
    return "border-transparent bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300";
  }
  if (["pending", "awaiting", "processing", "unpaid"].includes(normalized)) {
    return "border-transparent bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300";
  }
  if (["revoked", "cancelled", "canceled", "failed"].includes(normalized)) {
    return "border-transparent bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300";
  }
  return "border-border bg-secondary text-secondary-foreground";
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
  id,
  value,
  copied,
  onCopy,
  ariaLabel,
}: {
  id: string;
  value: string;
  copied: boolean;
  onCopy: (id: string, value: string) => void;
  ariaLabel: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 shrink-0 px-2 text-xs"
      onClick={() => onCopy(id, value)}
      aria-label={ariaLabel}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

export function DashboardClient({ session }: DashboardClientProps) {
  const [bunkerRevealed, setBunkerRevealed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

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

  async function handleCopy(id: string, value: string) {
    const copied = await copyToClipboard(value);
    if (!copied) {
      setCopiedKey(null);
      setCopyError(
        "Clipboard access was blocked. Select the value and copy it manually.",
      );
      return;
    }
    setCopyError(null);
    setCopiedKey(id);
    window.setTimeout(() => {
      setCopiedKey((current) => (current === id ? null : current));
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

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-8 overflow-x-hidden">
      <header className="border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Account
          </h1>
          <Badge variant="secondary">
            {session.mode === "demo" ? "Demo session" : "Belfry sign-in"}
          </Badge>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          Signed in with{" "}
          <span className="font-medium text-foreground">
            {session.discovery.name}
          </span>{" "}
          · Session expires{" "}
          {formatDateTime(new Date(session.exp * 1000).toISOString())}
        </p>
      </header>

      {copyError ? (
        <div
          className="rounded-md border border-border bg-sidebar px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {copyError}
        </div>
      ) : null}

      <section
        aria-labelledby="identity-heading"
        className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
      >
        <div className="flex items-center gap-3 border-b border-border bg-sidebar px-4 py-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-background text-sm font-semibold text-foreground ring-1 ring-border">
            {initials(displayName)}
          </div>
          <div className="min-w-0">
            <h2
              id="identity-heading"
              className="truncate text-base font-semibold text-foreground"
            >
              {displayName}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              {session.nip05 || session.npub}
            </p>
          </div>
          <div className="ml-auto hidden flex-wrap justify-end gap-1.5 sm:flex">
            <Badge variant="outline">
              {session.member ? "Member" : "Viewer"}
            </Badge>
            {session.steward ? <Badge variant="secondary">Steward</Badge> : null}
            {activePass ? (
              <Badge variant="secondary">Active pass</Badge>
            ) : (
              <Badge variant="outline">No active pass</Badge>
            )}
          </div>
        </div>

        {session.profile.about ? (
          <p className="border-b border-border px-4 py-3 text-sm text-muted-foreground">
            {session.profile.about}
          </p>
        ) : null}

        <dl className="divide-y divide-border text-sm">
          <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_1fr] sm:items-center">
            <dt className="text-muted-foreground">NIP-05</dt>
            <dd className="text-foreground">
              {session.nip05 || (
                <span className="text-muted-foreground">Not provided</span>
              )}
            </dd>
          </div>
          <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_1fr] sm:items-center">
            <dt className="text-muted-foreground">npub</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <code className="min-w-0 flex-1 font-mono text-xs break-all text-foreground">
                {session.npub}
              </code>
              <CopyButton
                id="npub"
                value={session.npub}
                copied={copiedKey === "npub"}
                onCopy={(id, value) => void handleCopy(id, value)}
                ariaLabel="Copy npub"
              />
            </dd>
          </div>
          <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_1fr] sm:items-center">
            <dt className="text-muted-foreground">Hex pubkey</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <code className="min-w-0 flex-1 font-mono text-xs break-all text-foreground">
                {session.pubkey}
              </code>
              <CopyButton
                id="pubkey"
                value={session.pubkey}
                copied={copiedKey === "pubkey"}
                onCopy={(id, value) => void handleCopy(id, value)}
                ariaLabel="Copy hex public key"
              />
            </dd>
          </div>
          <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_1fr] sm:items-center">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="text-foreground">
              {session.email || (
                <span className="text-muted-foreground">Not provided</span>
              )}
            </dd>
          </div>
          <div className="grid gap-1 px-4 py-2.5 sm:grid-cols-[120px_1fr] sm:items-center">
            <dt className="text-muted-foreground">Website</dt>
            <dd className="min-w-0">
              {website ? (
                <a
                  href={website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all text-brand no-underline transition-colors hover:text-primary"
                >
                  {website}
                </a>
              ) : (
                <span className="text-muted-foreground">Not provided</span>
              )}
            </dd>
          </div>
        </dl>
      </section>

      <section
        aria-labelledby="signer-heading"
        className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-sidebar px-4 py-3">
          <div>
            <h2
              id="signer-heading"
              className="text-base font-semibold text-foreground"
            >
              Signer connection
            </h2>
            <p className="text-xs text-muted-foreground">
              NIP-46 bunker URL returned by Belfry&apos;s token exchange.
            </p>
          </div>
          <Badge variant={session.bunkerUrl ? "secondary" : "outline"}>
            {session.bunkerUrl ? "Connected" : "Not connected"}
          </Badge>
        </div>
        <div className="space-y-3 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-sidebar px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
              {session.bunkerUrl
                ? bunkerRevealed
                  ? session.bunkerUrl
                  : BUNKER_MASK
                : "No signer connection was returned for this session."}
            </code>
            {session.bunkerUrl ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setBunkerRevealed((value) => !value)}
                  aria-pressed={bunkerRevealed}
                >
                  {bunkerRevealed ? (
                    <EyeOff className="size-3.5" />
                  ) : (
                    <Eye className="size-3.5" />
                  )}
                  {bunkerRevealed ? "Hide" : "Reveal"}
                </Button>
                <CopyButton
                  id="bunker"
                  value={session.bunkerUrl}
                  copied={copiedKey === "bunker"}
                  onCopy={(id, value) => void handleCopy(id, value)}
                  ariaLabel="Copy bunker connection URL"
                />
              </>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {session.mode === "demo"
              ? "Demo credential for layout testing only — it does not open a real signer session."
              : "Treat this URL like a password. It is stored in a signed, HttpOnly cookie and never included in exports."}
          </p>
          <p className="text-xs text-muted-foreground">
            API base:{" "}
            <code className="font-mono text-foreground">
              {session.discovery.api.base}
            </code>
          </p>
        </div>
      </section>

      <section
        aria-labelledby="passes-heading"
        className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-sidebar px-4 py-3">
          <h2
            id="passes-heading"
            className="text-base font-semibold text-foreground"
          >
            Passes &amp; tiers
          </h2>
          <span className="text-xs text-muted-foreground">
            {activePasses.length} active · {session.passes.length} total{" "}
            {session.passes.length === 1 ? "pass" : "passes"}
          </span>
        </div>
        {session.passes.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            No pass rows in this session. Pass details come from{" "}
            <code className="font-mono text-xs">GET /api/v1/me</code>, which
            requires a NIP-98 signed lookup through your NIP-46 signer.
          </p>
        ) : (
          <div className="no-scrollbar w-full max-w-full overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="text-left text-xs tracking-wide text-muted-foreground uppercase">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Pass</th>
                  <th className="px-4 py-2 font-medium">Tier</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Start</th>
                  <th className="px-4 py-2 font-medium">End</th>
                  <th className="px-4 py-2 font-medium">Payment</th>
                  <th className="px-4 py-2 text-right font-medium">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {session.passes.map((pass: BelfryPass, index: number) => {
                  const state = pass.state || "unknown";
                  return (
                    <tr
                      key={`${pass.id}-${index}`}
                      className="transition-colors duration-150 hover:bg-muted/50"
                    >
                      <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground whitespace-nowrap">
                        #{pass.id}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-foreground">
                        {pass.tier ?? "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge
                          variant="outline"
                          className={cn(passToneClass(state))}
                        >
                          {state}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                        {formatDate(pass.date_start)}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                        {formatDate(pass.date_end)}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {pass.payment ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs text-muted-foreground">
                        {pass.tokens.toLocaleString("en-US")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        id="export-panel"
        aria-labelledby="export-heading"
        className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
      >
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border bg-sidebar px-4 py-3">
          <div>
            <h2
              id="export-heading"
              className="text-base font-semibold text-foreground"
            >
              Export your data
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Choose a dataset and fields. The preview and downloads use the same
              formatter.
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {noFieldsSelected ? (
              <>
                <Button type="button" size="sm" disabled>
                  <Download />
                  Download CSV
                </Button>
                <Button type="button" size="sm" variant="outline" disabled>
                  <Download />
                  Download JSON
                </Button>
              </>
            ) : (
              <>
                <Button asChild size="sm">
                  <a href={csvHref} download>
                    <Download />
                    Download CSV
                  </a>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <a href={jsonHref} download>
                    <Download />
                    Download JSON
                  </a>
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="grid min-w-0 gap-6 p-4 sm:p-5 lg:grid-cols-[240px_1fr]">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="export-dataset"
                className="text-sm font-medium text-foreground"
              >
                Dataset
              </label>
              <Select
                value={dataset}
                onValueChange={(value) => changeDataset(value as ExportDataset)}
              >
                <SelectTrigger id="export-dataset" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPORT_DATASETS.map((entry) => (
                    <SelectItem key={entry.value} value={entry.value}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {datasetDefinition.description}
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">Fields</span>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={selectAllFields}
                  >
                    All
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={clearFields}
                  >
                    None
                  </Button>
                </div>
              </div>
              <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-md border border-border p-2.5">
                {DATASET_FIELDS[dataset].map((field) => {
                  const checked = selectedFields.includes(field.key);
                  return (
                    <label
                      key={field.key}
                      className="flex items-center gap-2 text-sm text-foreground"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleField(field.key)}
                        className="size-4 accent-[var(--accent)]"
                      />
                      <span>{field.label}</span>
                      {field.hint ? (
                        <span className="ml-auto text-[11px] text-muted-foreground">
                          {field.hint}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-foreground">Preview</span>
              <div className="flex items-center gap-1 rounded-md bg-secondary p-0.5">
                <Button
                  type="button"
                  size="sm"
                  variant={previewFormat === "csv" ? "outline" : "ghost"}
                  className="h-6 px-2 text-xs"
                  onClick={() => setPreviewFormat("csv")}
                >
                  CSV
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={previewFormat === "json" ? "outline" : "ghost"}
                  className="h-6 px-2 text-xs"
                  onClick={() => setPreviewFormat("json")}
                >
                  JSON
                </Button>
              </div>
            </div>
            <pre className="max-h-80 min-h-[180px] max-w-full overflow-auto rounded-md border border-border bg-sidebar p-3 font-mono text-xs break-words whitespace-pre text-foreground">
              {preview || "Select at least one field to preview."}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
