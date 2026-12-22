import type { Metadata } from "next";
import Link from "next/link";

import { HubExplorerClient } from "@/components/HubExplorerClient";
import { HubFooter } from "@/components/HubFooter";
import { listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Explore Hub",
  description:
    "Search community knowledge semantically, explore the 3D hub map, and browse wiki guides for every room and outdoor zone.",
};

export default function HomePage() {
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <div className="hub-shell">
      <main id="main" className="hub-main">
        <section className="hub-hero">
          <div className="hub-hero-copy">
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              OpenBelfry Hub Wiki
            </p>
            <h1>
              Find your way around the hub.
              <span className="accent">Know the rules before you go.</span>
            </h1>
            <p className="lead">
              Semantic search across community guides, an interactive 3D map of every room and
              outdoor zone, and Walk-and-Talk video walkthroughs that turn a quick phone recording
              into a publishable wiki page.
            </p>
            <div className="hub-hero-actions">
              <Link href="/create" className="btn btn-primary btn-lg">
                Create / Video Wiki
                <span aria-hidden="true">→</span>
              </Link>
              <Link href="/rooms" className="btn btn-secondary btn-lg">
                Rooms &amp; 3D Scan
              </Link>
            </div>
            <ul className="hub-hero-stats" aria-label="Hub summary">
              <li>
                <strong>{pages.length}</strong>
                <span>published guides</span>
              </li>
              <li>
                <strong>{rooms.length}</strong>
                <span>mapped rooms</span>
              </li>
              <li>
                <strong>3D</strong>
                <span>pins, rooms &amp; scans</span>
              </li>
            </ul>
          </div>
        </section>

        <HubExplorerClient rooms={rooms} pages={pages} />
      </main>
      <HubFooter />
    </div>
  );
}
