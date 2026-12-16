import Link from "next/link";

import { type JobFilters, jobsUrl } from "@/lib/jobs/filters";

/** `filters.page` must be a page that exists. */
export function Pagination({ filters, pages }: { filters: JobFilters; pages: number }) {
  const { page } = filters;
  if (pages <= 1) return null;
  const link = (label: string, target: number) => (
    <Link href={jobsUrl({ ...filters, page: target })} className="underline">
      {label}
    </Link>
  );
  return (
    <nav
      aria-label="Pages"
      className="mt-6 grid grid-cols-3 items-center text-sm text-neutral-600"
    >
      <span className="flex gap-4">
        {page > 1 && (
          <>
            {link("First", 1)}
            {link("Previous", page - 1)}
          </>
        )}
      </span>
      <span className="text-center">
        Page {page} of {pages}
      </span>
      <span className="flex justify-end gap-4">
        {page < pages && (
          <>
            {link("Next", page + 1)}
            {link("Last", pages)}
          </>
        )}
      </span>
    </nav>
  );
}
