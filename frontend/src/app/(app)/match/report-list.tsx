import Link from "next/link";

import type { MatchReportSummary } from "@/server/match-reports";

import { LocalTime } from "../local-time";

export function ReportList({ reports, label }: { reports: MatchReportSummary[]; label: string }) {
  return (
    <ul aria-label={label} className="divide-y divide-neutral-200">
      {reports.map((report) => (
        <li key={report.id} className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0">
            <Link
              href={`/match/${report.id}`}
              className="font-medium break-words text-neutral-900 hover:underline"
            >
              {report.jobTitle ?? "Untitled job"}
            </Link>
            <p className="text-xs break-words text-neutral-500">
              {report.resumeName} · <LocalTime iso={report.createdAt.toISOString()} />
            </p>
          </div>
          <span className="shrink-0 text-sm text-neutral-500">
            <span className="text-lg font-semibold text-neutral-900">{report.score}</span>/100
          </span>
        </li>
      ))}
    </ul>
  );
}
