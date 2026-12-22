import { NextRequest, NextResponse } from "next/server";

import { getActiveSession } from "@/lib/active-session";
import {
  buildExportFilename,
  flattenSessionForExport,
  isExportDataset,
  isExportFormat,
  pickExportFields,
  resolveSelectedFields,
  toCsv,
  toJson,
} from "@/lib/export";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function errorJson(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ error, message }, { status, headers: NO_STORE });
}

/**
 * GET /api/belfry/export?format=csv|json&dataset=passes|profile|all&fields=a,b,c
 *
 * Streams an attachment download built from the signed-in session.
 * Returns 401 when unauthenticated and 400 for invalid query parameters.
 */
export async function GET(request: NextRequest) {
  const session = getActiveSession(request.cookies);
  if (!session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to export your data.");
  }

  const params = request.nextUrl.searchParams;

  const format = params.get("format") ?? "csv";
  if (!isExportFormat(format)) {
    return errorJson(400, "invalid_format", "format must be either csv or json.");
  }

  const dataset = params.get("dataset") ?? "all";
  if (!isExportDataset(dataset)) {
    return errorJson(
      400,
      "invalid_dataset",
      "dataset must be one of: passes, profile, all.",
    );
  }

  let fields: string[];
  if (params.has("fields")) {
    const rawFields = params.get("fields") ?? "";
    fields = resolveSelectedFields(dataset, rawFields.split(","));
    if (fields.length === 0) {
      return errorJson(
        400,
        "invalid_fields",
        `fields must include at least one column from the "${dataset}" dataset.`,
      );
    }
  } else {
    fields = resolveSelectedFields(dataset);
  }

  const rows = flattenSessionForExport(session, dataset);
  const projected = pickExportFields(rows, fields);
  const filename = buildExportFilename(dataset, format);

  const body =
    format === "csv" ? toCsv(projected, fields) : `${toJson(projected, true)}\n`;
  const contentType =
    format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
