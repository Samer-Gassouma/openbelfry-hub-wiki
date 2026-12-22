import { describe, expect, it } from "vitest";

import {
  DATASET_FIELDS,
  EXPORT_DATASETS,
  buildExportFilename,
  buildExportUrl,
  escapeCsvCell,
  flattenSessionForExport,
  isExportDataset,
  isExportFormat,
  pickExportFields,
  resolveSelectedFields,
  toCsv,
  toJson,
} from "@/lib/export";
import { createDemoSession, DEMO_NPUB, DEMO_PUBKEY } from "@/lib/demo-data";
import type { BelfrySession, ExportDataset } from "@/lib/types";

function demoSession(): BelfrySession {
  return { ...createDemoSession("valleyofthecommons.com"), v: 1, iat: 1_000, exp: 29_800 };
}

function sessionWithoutPasses(): BelfrySession {
  return { ...demoSession(), passes: [] };
}

describe("escapeCsvCell (RFC 4180)", () => {
  it("leaves plain values untouched", () => {
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell("")).toBe("");
    expect(escapeCsvCell(0)).toBe("0");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell(false)).toBe("false");
    expect(escapeCsvCell(true)).toBe("true");
  });

  it("maps null and undefined to empty cells", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
  });

  it("quotes cells containing commas", () => {
    expect(escapeCsvCell("Ada, Lovelace")).toBe('"Ada, Lovelace"');
  });

  it("doubles embedded double quotes and wraps the cell", () => {
    expect(escapeCsvCell('Grace "Amazing" Hopper')).toBe('"Grace ""Amazing"" Hopper"');
    expect(escapeCsvCell('"')).toBe('""""');
  });

  it("quotes cells containing LF, CR, or CRLF and preserves the bytes", () => {
    expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(escapeCsvCell("line1\rline2")).toBe('"line1\rline2"');
    expect(escapeCsvCell("line1\r\nline2")).toBe('"line1\r\nline2"');
    expect(escapeCsvCell("a,b\nc\"d")).toBe('"a,b\nc""d"');
  });

  it("serializes objects and arrays as compact JSON, then escapes them", () => {
    expect(escapeCsvCell({ a: 1, b: "x,y" })).toBe('"{""a"":1,""b"":""x,y""}"');
    expect(escapeCsvCell([1, 2])).toBe('"[1,2]"');
    expect(escapeCsvCell({ nested: { list: [1, "two"] } })).toBe(
      '"{""nested"":{""list"":[1,""two""]}}"',
    );
    expect(escapeCsvCell({ ok: true })).toBe('"{""ok"":true}"');
  });

  it("formats Date values as ISO 8601", () => {
    expect(escapeCsvCell(new Date("2026-12-21T17:35:31.000Z"))).toBe("2026-12-21T17:35:31.000Z");
  });
});

describe("toCsv", () => {
  const rows = [
    { id: 1, name: "Ada, Lovelace" },
    { id: 2, name: 'Grace "Amazing" Hopper', extra: true },
  ];

  it("infers columns from all rows in first-seen order and uses CRLF", () => {
    expect(toCsv(rows)).toBe(
      'id,name,extra\r\n1,"Ada, Lovelace",\r\n2,"Grace ""Amazing"" Hopper",true\r\n',
    );
  });

  it("honors explicit columns and their order", () => {
    expect(toCsv(rows, ["name", "id"])).toBe(
      'name,id\r\n"Ada, Lovelace",1\r\n"Grace ""Amazing"" Hopper",2\r\n',
    );
  });

  it("supports labeled column objects and escapes header cells", () => {
    expect(toCsv(rows, [{ key: "name", header: "Full, Name" }, "id"])).toBe(
      '"Full, Name",id\r\n"Ada, Lovelace",1\r\n"Grace ""Amazing"" Hopper",2\r\n',
    );
  });

  it("returns an empty string for no rows and no columns", () => {
    expect(toCsv([])).toBe("");
    expect(toCsv([], [])).toBe("");
  });

  it("still writes a header when columns are explicit and rows are empty", () => {
    expect(toCsv([], ["name", "id"])).toBe("name,id\r\n");
  });

  it("preserves embedded newlines inside quoted cells", () => {
    const csv = toCsv([{ note: "first\nsecond", id: 7 }], ["note", "id"]);
    expect(csv).toBe('note,id\r\n"first\nsecond",7\r\n');
  });

  it("handles null, undefined, and nested values in rows", () => {
    const csv = toCsv(
      [{ a: null, b: undefined, c: { k: "v" }, d: [1, 2] }],
      ["a", "b", "c", "d"],
    );
    expect(csv).toBe('a,b,c,d\r\n,,"{""k"":""v""}","[1,2]"\r\n');
  });
});

describe("toJson", () => {
  it("pretty-prints by default and supports compact output", () => {
    const data = [{ b: 1, a: 2 }];
    expect(toJson(data)).toBe('[\n  {\n    "b": 1,\n    "a": 2\n  }\n]');
    expect(toJson(data, false)).toBe('[{"b":1,"a":2}]');
    expect(toJson(null)).toBe("null");
  });

  it("round-trips selected rows", () => {
    const rows = flattenSessionForExport(demoSession(), "passes");
    const projected = pickExportFields(rows, ["id", "state", "tier"]);
    expect(JSON.parse(toJson(projected, true))).toEqual([
      { id: 2041, state: "active", tier: "Steward Circle" },
      { id: 1187, state: "expired", tier: "Community" },
    ]);
  });
});

describe("flattenSessionForExport", () => {
  it("matches every advertised dataset field in order", () => {
    const session = demoSession();
    for (const dataset of EXPORT_DATASETS) {
      const rows = flattenSessionForExport(session, dataset.value);
      expect(rows.length).toBeGreaterThan(0);
      expect(Object.keys(rows[0] as object)).toEqual(
        DATASET_FIELDS[dataset.value].map((field) => field.key),
      );
    }
  });

  it("exports passes as one row per pass with the Belfry pass shape", () => {
    const rows = flattenSessionForExport(demoSession(), "passes");
    expect(rows).toEqual([
      {
        id: 2041,
        state: "active",
        tier: "Steward Circle",
        date_start: "2026-01-01",
        date_end: "2026-12-31",
        payment: "paid",
        tokens: 240,
      },
      {
        id: 1187,
        state: "expired",
        tier: "Community",
        date_start: "2025-01-01",
        date_end: "2025-12-31",
        payment: "paid",
        tokens: 0,
      },
    ]);
  });

  it("exports the profile as one identity row", () => {
    const rows = flattenSessionForExport(demoSession(), "profile");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      pubkey: DEMO_PUBKEY,
      npub: DEMO_NPUB,
      nip05: "avery@valleyofthecommons.com",
      email: "avery@example.org",
      auth_mode: "demo",
      member: true,
      steward: false,
      name: "Avery Linden",
      display_name: "Avery Linden",
      pass_count: 2,
      active_pass: true,
    });
  });

  it("exports all data as a flat table with profile repeated per pass", () => {
    const rows = flattenSessionForExport(demoSession(), "all");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      pubkey: DEMO_PUBKEY,
      npub: DEMO_NPUB,
      nip05: "avery@valleyofthecommons.com",
      auth_mode: "demo",
      pass_count: 2,
      pass_id: 2041,
      pass_state: "active",
      pass_tier: "Steward Circle",
      pass_date_start: "2026-01-01",
      pass_date_end: "2026-12-31",
      pass_payment: "paid",
      pass_tokens: 240,
      pass_active: true,
    });
    expect(rows[1]).toMatchObject({
      pass_id: 1187,
      pass_state: "expired",
      pass_active: false,
    });
  });

  it("handles sessions with no passes", () => {
    const session = sessionWithoutPasses();
    expect(flattenSessionForExport(session, "passes")).toEqual([]);

    const profileRows = flattenSessionForExport(session, "profile");
    expect(profileRows[0]).toMatchObject({ pass_count: 0, active_pass: false });

    const allRows = flattenSessionForExport(session, "all");
    expect(allRows).toHaveLength(1);
    expect(allRows[0]).toMatchObject({
      pubkey: DEMO_PUBKEY,
      pass_count: 0,
      pass_id: null,
      pass_state: null,
      pass_tokens: null,
      pass_active: false,
    });
  });

  it("never includes the bunker URL or its secret in any export", () => {
    const session = demoSession();
    const secret = "demo-only-not-a-real-credential";
    expect(JSON.stringify(session)).toContain(secret);

    for (const dataset of ["passes", "profile", "all"] as ExportDataset[]) {
      const rows = flattenSessionForExport(session, dataset);
      const serialized = JSON.stringify(rows);
      const csv = toCsv(rows);
      expect(serialized).not.toContain(secret);
      expect(serialized).not.toContain("bunker://");
      expect(csv).not.toContain(secret);
      expect(csv).not.toContain("bunker://");
    }
  });
});

describe("field selection", () => {
  it("resolves allowed fields, preserving order and removing duplicates/unknowns", () => {
    expect(resolveSelectedFields("passes", ["state", "id", "bogus", "state", " tier "])).toEqual([
      "state",
      "id",
      "tier",
    ]);
    expect(resolveSelectedFields("passes")).toEqual([
      "id",
      "state",
      "tier",
      "date_start",
      "date_end",
      "payment",
      "tokens",
    ]);
    expect(resolveSelectedFields("passes", ["bogus", "nope"])).toEqual([]);
  });

  it("projects rows onto selected fields and fills missing values with null", () => {
    const rows = flattenSessionForExport(demoSession(), "all");
    const projected = pickExportFields(rows, ["pass_state", "pubkey", "missing"]);
    expect(projected).toEqual([
      { pass_state: "active", pubkey: DEMO_PUBKEY, missing: null },
      { pass_state: "expired", pubkey: DEMO_PUBKEY, missing: null },
    ]);
    expect(Object.keys(projected[0] as object)).toEqual(["pass_state", "pubkey", "missing"]);
  });

  it("renders selected fields as CSV with only the chosen columns", () => {
    const rows = flattenSessionForExport(demoSession(), "passes");
    const selected = resolveSelectedFields("passes", ["tier", "id"]);
    const csv = toCsv(pickExportFields(rows, selected), selected);
    expect(csv).toBe("tier,id\r\nSteward Circle,2041\r\nCommunity,1187\r\n");
  });
});

describe("export URLs and filenames", () => {
  it("validates dataset and format guards", () => {
    expect(isExportDataset("all")).toBe(true);
    expect(isExportDataset("passes")).toBe(true);
    expect(isExportDataset("profile")).toBe(true);
    expect(isExportDataset("members")).toBe(false);
    expect(isExportFormat("csv")).toBe(true);
    expect(isExportFormat("json")).toBe(true);
    expect(isExportFormat("xml")).toBe(false);
  });

  it("builds download URLs with encoded query parameters", () => {
    const url = new URL(
      buildExportUrl({
        dataset: "passes",
        format: "csv",
        fields: ["id", "state", "tier"],
      }),
      "http://localhost:3000",
    );
    expect(url.pathname).toBe("/api/belfry/export");
    expect(url.searchParams.get("format")).toBe("csv");
    expect(url.searchParams.get("dataset")).toBe("passes");
    expect(url.searchParams.get("fields")).toBe("id,state,tier");

    const noFields = new URL(
      buildExportUrl({ dataset: "profile", format: "json" }),
      "http://localhost:3000",
    );
    expect(noFields.searchParams.has("fields")).toBe(false);
  });

  it("builds UTC-stamped attachment filenames", () => {
    const now = new Date("2026-12-21T17:35:31.000Z");
    expect(buildExportFilename("all", "csv", now)).toBe("belfry-all-20261221T173531Z.csv");
    expect(buildExportFilename("passes", "json", now)).toBe(
      "belfry-passes-20261221T173531Z.json",
    );
  });
});
