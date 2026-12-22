import type {
  BelfryPass,
  BelfrySession,
  ExportDataset,
  ExportDatasetDefinition,
  ExportField,
  ExportFormat,
  ExportRow,
} from "./types";

/**
 * RFC 4180 CSV + JSON export helpers shared by the browser preview and the
 * server download route. This module has no server-only imports.
 */

export const EXPORT_DATASETS: ExportDatasetDefinition[] = [
  {
    value: "all",
    label: "All data",
    description: "Profile, membership, and every pass in one flat table.",
    fields: [
      { key: "pubkey", label: "Public key", hint: "64-character hex" },
      { key: "npub", label: "npub", hint: "Bech32 public key" },
      { key: "nip05", label: "NIP-05", hint: "name@domain" },
      { key: "email", label: "Email" },
      { key: "auth_mode", label: "Auth mode", hint: "belfry or demo" },
      { key: "member", label: "Member" },
      { key: "steward", label: "Steward" },
      { key: "name", label: "Profile name" },
      { key: "display_name", label: "Display name" },
      { key: "about", label: "About" },
      { key: "picture", label: "Picture URL" },
      { key: "website", label: "Website" },
      { key: "pass_count", label: "Pass count" },
      { key: "pass_id", label: "Pass ID" },
      { key: "pass_state", label: "Pass state" },
      { key: "pass_tier", label: "Pass tier" },
      { key: "pass_date_start", label: "Pass start" },
      { key: "pass_date_end", label: "Pass end" },
      { key: "pass_payment", label: "Pass payment" },
      { key: "pass_tokens", label: "Pass tokens" },
      { key: "pass_active", label: "Pass active" },
    ],
  },
  {
    value: "passes",
    label: "Passes",
    description: "One row per pass: state, tier, dates, payment, and tokens.",
    fields: [
      { key: "id", label: "Pass ID" },
      { key: "state", label: "State" },
      { key: "tier", label: "Tier" },
      { key: "date_start", label: "Start date" },
      { key: "date_end", label: "End date" },
      { key: "payment", label: "Payment" },
      { key: "tokens", label: "Tokens" },
    ],
  },
  {
    value: "profile",
    label: "Profile",
    description: "One row with identity, profile metadata, and membership flags.",
    fields: [
      { key: "pubkey", label: "Public key", hint: "64-character hex" },
      { key: "npub", label: "npub", hint: "Bech32 public key" },
      { key: "nip05", label: "NIP-05", hint: "name@domain" },
      { key: "email", label: "Email" },
      { key: "auth_mode", label: "Auth mode", hint: "belfry or demo" },
      { key: "member", label: "Member" },
      { key: "steward", label: "Steward" },
      { key: "name", label: "Profile name" },
      { key: "display_name", label: "Display name" },
      { key: "about", label: "About" },
      { key: "picture", label: "Picture URL" },
      { key: "website", label: "Website" },
      { key: "pass_count", label: "Pass count" },
      { key: "active_pass", label: "Has active pass" },
    ],
  },
];

export const DATASET_FIELDS: Record<ExportDataset, ExportField[]> = {
  all: EXPORT_DATASETS.find((dataset) => dataset.value === "all")?.fields ?? [],
  passes: EXPORT_DATASETS.find((dataset) => dataset.value === "passes")?.fields ?? [],
  profile: EXPORT_DATASETS.find((dataset) => dataset.value === "profile")?.fields ?? [],
};

const DATASET_VALUES: ExportDataset[] = ["all", "passes", "profile"];
const FORMAT_VALUES: ExportFormat[] = ["csv", "json"];

export function isExportDataset(value: unknown): value is ExportDataset {
  return typeof value === "string" && (DATASET_VALUES as string[]).includes(value);
}

export function isExportFormat(value: unknown): value is ExportFormat {
  return typeof value === "string" && (FORMAT_VALUES as string[]).includes(value);
}

export type CsvColumn = string | { key: string; header?: string };

function normalizeColumn(column: CsvColumn): { key: string; header: string } {
  if (typeof column === "string") return { key: column, header: column };
  return { key: column.key, header: column.header ?? column.key };
}

/**
 * Escapes one CSV cell according to RFC 4180:
 * - null and undefined become an empty cell
 * - objects and arrays are serialized as compact JSON
 * - fields containing commas, double quotes, CR, or LF are wrapped in double quotes
 * - embedded double quotes are doubled
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";

  let text: string;
  if (typeof value === "string") {
    text = value;
  } else if (value instanceof Date) {
    text = value.toISOString();
  } else if (typeof value === "object") {
    text = JSON.stringify(value) ?? "";
  } else {
    text = String(value);
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function inferColumns(rows: ExportRow[]): Array<{ key: string; header: string }> {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return keys.map((key) => ({ key, header: key }));
}

/**
 * Serializes rows to RFC 4180 CSV using CRLF line endings.
 * When `columns` is omitted, the union of row keys is used in first-seen order.
 * A trailing CRLF is included whenever output is non-empty.
 */
export function toCsv(rows: ExportRow[], columns?: CsvColumn[]): string {
  const resolved = columns ? columns.map(normalizeColumn) : inferColumns(rows);
  if (resolved.length === 0) return "";

  const lines: string[] = [
    resolved.map((column) => escapeCsvCell(column.header)).join(","),
  ];
  for (const row of rows) {
    lines.push(resolved.map((column) => escapeCsvCell(row[column.key])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** Serializes data as JSON (pretty-printed with two spaces by default). */
export function toJson(data: unknown, pretty = true): string {
  const json = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  return json ?? "null";
}

function isActivePass(pass: BelfryPass): boolean {
  return typeof pass.state === "string" && pass.state.trim().toLowerCase() === "active";
}

function profileRow(session: BelfrySession): ExportRow {
  const profile = session.profile ?? {};
  return {
    pubkey: session.pubkey,
    npub: session.npub,
    nip05: session.nip05 ?? null,
    email: session.email ?? null,
    auth_mode: session.mode,
    member: session.member,
    steward: session.steward,
    name: profile.name ?? null,
    display_name: profile.displayName ?? null,
    about: profile.about ?? null,
    picture: profile.picture ?? null,
    website: profile.website ?? null,
    pass_count: session.passes.length,
    active_pass: session.passes.some(isActivePass),
  };
}

function passFields(pass: BelfryPass): ExportRow {
  return {
    id: pass.id,
    state: pass.state,
    tier: pass.tier ?? null,
    date_start: pass.date_start ?? null,
    date_end: pass.date_end ?? null,
    payment: pass.payment ?? null,
    tokens: pass.tokens ?? 0,
  };
}

/**
 * Flattens a session into export rows for the requested dataset.
 *
 * - `passes`: one row per pass (no rows when the member has no passes)
 * - `profile`: one row with identity, profile, and membership fields
 * - `all`: one row per pass with profile columns repeated; if there are no
 *   passes, one row with null pass columns is returned
 *
 * The bunker URL is intentionally never included in exports.
 */
export function flattenSessionForExport(
  session: BelfrySession,
  dataset: ExportDataset,
): ExportRow[] {
  if (dataset === "passes") {
    return session.passes.map(passFields);
  }
  if (dataset === "profile") {
    return [profileRow(session)];
  }

  const profile = profileRow(session);
  const base: ExportRow = {
    pubkey: profile.pubkey,
    npub: profile.npub,
    nip05: profile.nip05,
    email: profile.email,
    auth_mode: profile.auth_mode,
    member: profile.member,
    steward: profile.steward,
    name: profile.name,
    display_name: profile.display_name,
    about: profile.about,
    picture: profile.picture,
    website: profile.website,
    pass_count: profile.pass_count,
  };

  if (session.passes.length === 0) {
    return [
      {
        ...base,
        pass_id: null,
        pass_state: null,
        pass_tier: null,
        pass_date_start: null,
        pass_date_end: null,
        pass_payment: null,
        pass_tokens: null,
        pass_active: false,
      },
    ];
  }

  return session.passes.map((pass) => ({
    ...base,
    pass_id: pass.id,
    pass_state: pass.state,
    pass_tier: pass.tier ?? null,
    pass_date_start: pass.date_start ?? null,
    pass_date_end: pass.date_end ?? null,
    pass_payment: pass.payment ?? null,
    pass_tokens: pass.tokens ?? 0,
    pass_active: isActivePass(pass),
  }));
}

/**
 * Resolves requested field names against a dataset's allowed columns.
 * Unknown fields are ignored, duplicates removed, and request order preserved.
 * With no `fields` argument, every column of the dataset is returned.
 */
export function resolveSelectedFields(
  dataset: ExportDataset,
  fields?: string[],
): string[] {
  const allowed = DATASET_FIELDS[dataset].map((field) => field.key);
  if (fields === undefined) return allowed;

  const allowedSet = new Set(allowed);
  const seen = new Set<string>();
  const selected: string[] = [];
  for (const raw of fields) {
    const key = raw.trim();
    if (key && allowedSet.has(key) && !seen.has(key)) {
      seen.add(key);
      selected.push(key);
    }
  }
  return selected;
}

/** Projects rows onto the selected fields, in the given order; missing values become null. */
export function pickExportFields(rows: ExportRow[], fields: string[]): ExportRow[] {
  return rows.map((row) => {
    const picked: ExportRow = {};
    for (const field of fields) {
      picked[field] = row[field] ?? null;
    }
    return picked;
  });
}

/** Builds the same-origin download URL used by the dashboard buttons. */
export function buildExportUrl(params: {
  dataset: ExportDataset;
  format: ExportFormat;
  fields?: string[];
}): string {
  const search = new URLSearchParams();
  search.set("format", params.format);
  search.set("dataset", params.dataset);
  if (params.fields && params.fields.length > 0) {
    search.set("fields", params.fields.join(","));
  }
  return `/api/belfry/export?${search.toString()}`;
}

/** Generates a UTC-stamped attachment filename, e.g. belfry-all-20261221T173531Z.csv. */
export function buildExportFilename(
  dataset: ExportDataset,
  format: ExportFormat,
  now: Date = new Date(),
): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `belfry-${dataset}-${stamp}.${format}`;
}
