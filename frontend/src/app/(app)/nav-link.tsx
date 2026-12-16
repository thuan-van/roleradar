"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** A link in the header, marked while the user is on that page or one below it. */
export function NavLink({ href, children }: { href: string; children: string }) {
  const pathname = usePathname();
  const isCurrent = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={isCurrent ? "page" : undefined}
      className={
        isCurrent ? "font-medium text-accent" : "text-neutral-600 hover:text-neutral-900"
      }
    >
      {children}
    </Link>
  );
}
