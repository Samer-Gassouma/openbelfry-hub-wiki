import type { Metadata } from "next";
import Link from "next/link";

import { HubFooter } from "@/components/HubFooter";
import { RoomsManagerClient } from "@/components/RoomsManagerClient";
import { listRooms } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Rooms & 3D Scan",
  description:
    "Manage hub rooms, floors, zones, coordinates, and optional .glb 3D scans for the spatial hub map.",
};

export default function RoomsPage() {
  const rooms = listRooms();

  return (
    <div className="hub-shell">
      <main id="main" className="hub-main">
        <div className="rooms-page">
          <header className="editor-header">
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              Host room manager
            </p>
            <h1>Rooms &amp; 3D Scan</h1>
            <p className="lead-sm">
              Every room on the 3D map lives here: floor, zone type, spatial coordinates, and an
              optional .glb 3D scan that can be toggled from the Explore Hub map.
            </p>
            <div className="hub-hero-actions">
              <Link href="/" className="btn btn-secondary">
                Open 3D map
              </Link>
            </div>
          </header>

          <RoomsManagerClient initialRooms={rooms} />
        </div>
      </main>
      <HubFooter />
    </div>
  );
}
