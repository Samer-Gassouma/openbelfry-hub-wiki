import Link from "next/link";

export function HubFooter() {
  return (
    <footer className="hub-footer">
      <div className="hub-footer-brand">
        <span className="hub-footer-dot" aria-hidden="true" />
        <span>OpenBelfry Hub Wiki</span>
      </div>
      <nav className="hub-footer-links" aria-label="Footer">
        <Link href="/">Explore Hub</Link>
        <Link href="/create">Create / Video Wiki</Link>
        <Link href="/rooms">Rooms &amp; 3D Scan</Link>
      </nav>
      <span className="hub-footer-note">Belfry auth · SQLite + Qdrant semantic search · Three.js spatial map</span>
    </footer>
  );
}
