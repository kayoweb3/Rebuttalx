import { NextResponse, type NextRequest } from "next/server";

import { writeAuditLog } from "@/lib/audit";
import { authorizeStaff } from "@/lib/auth";
import { buildReport, reportToCsv, resolvePeriod } from "@/lib/reports/compute";
import { REPORT_TYPES, type ReportType } from "@/lib/reports/types";
import { createClient } from "@/lib/supabase/server";
import { requestNow } from "@/lib/time";

/**
 * GET /api/admin/reports/{type}?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv|json
 * Staff only (reviewer/admin): 401 without a session, 403 for other roles.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/admin/reports/[type]">) {
  const guard = await authorizeStaff("reviewer");
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });

  const { type } = await ctx.params;
  if (!(REPORT_TYPES as readonly string[]).includes(type)) {
    return NextResponse.json({ ok: false, error: `Unknown report type. Use one of: ${REPORT_TYPES.join(", ")}` }, { status: 404 });
  }

  const sp = request.nextUrl.searchParams;
  const now = await requestNow();
  const period = resolvePeriod(type as ReportType, now.toISOString().slice(0, 10), sp.get("from") ?? undefined, sp.get("to") ?? undefined);
  const report = await buildReport(await createClient(), type as ReportType, period, now.toISOString());

  await writeAuditLog({
    actor_id: guard.ctx.user.id,
    actor_kind: guard.ctx.profile.role === "admin" ? "admin" : "reviewer",
    workflow_step: "reporting",
    action: "report.exported",
    status: "success",
    details: { report_type: type, period, format: sp.get("format") ?? "json" },
  });

  const filename = `rebuttalx_${type}_${period.from}_${period.to}`;
  if (sp.get("format") === "csv") {
    return new NextResponse(`﻿${reportToCsv(report)}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}.csv"`,
        "cache-control": "no-store",
      },
    });
  }
  return NextResponse.json(
    { ok: true, report },
    { headers: { "content-disposition": `inline; filename="${filename}.json"`, "cache-control": "no-store" } },
  );
}
