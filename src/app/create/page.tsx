import type { Metadata } from "next";

import { HubFooter } from "@/components/HubFooter";
import { WikiEditorClient } from "@/components/WikiEditorClient";
import { listRooms } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create / Video Wiki",
  description:
    "Author a hub wiki guide with the standard editor or turn a Walk-and-Talk video into an AI-drafted wiki page.",
};

export default function CreatePage() {
  const rooms = listRooms();

  return (
    <div className="hub-shell">
      <main id="main" className="hub-main">
        <WikiEditorClient mode="create" rooms={rooms} />
      </main>
      <HubFooter />
    </div>
  );
}
