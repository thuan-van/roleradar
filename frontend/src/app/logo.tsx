/** The same drawing as icon.svg. */
export function Logo() {
  return (
    <svg aria-hidden viewBox="0 0 32 32" className="h-5 w-5 shrink-0">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeWidth="2.5">
        <path d="M16 6a10 10 0 1 0 10 10" opacity=".6" />
        <path d="M16 11a5 5 0 1 0 5 5" />
        <path d="M16 16l7-7" />
      </g>
    </svg>
  );
}
