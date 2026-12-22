import Link from "next/link";

export function BrandMark() {
  return (
    <Link href="/" className="brand" aria-label="OpenBelfry Next.js starter home">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 20h16" />
          <path d="M7 20V9l5-4 5 4v11" />
          <path d="M10 20v-5h4v5" />
          <path d="M12 2v3" />
        </svg>
      </span>
      <span className="brand-text">
        <span className="brand-name">OpenBelfry</span>
        <span className="brand-sub">nextjs-starter</span>
      </span>
    </Link>
  );
}
