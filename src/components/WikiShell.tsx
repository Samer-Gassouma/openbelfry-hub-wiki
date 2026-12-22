import type { ReactNode } from "react";

import type { Room, WikiPage } from "@/lib/db";

import { PageTransition } from "./PageTransition";
import { SidebarNav } from "./SidebarNav";
import { TopBar } from "./TopBar";

interface WikiShellProps {
  rooms: Room[];
  pages: WikiPage[];
  children: ReactNode;
}

/** Shared 3-column wiki shell: top bar, left navigation, and reading column. */
export function WikiShell({ rooms, pages, children }: WikiShellProps) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <TopBar rooms={rooms} pages={pages} />
      <div className="mx-auto flex w-full max-w-[1440px] flex-1">
        <aside className="hidden w-[260px] shrink-0 border-r border-border bg-[var(--sidebar)] lg:block">
          <div className="sticky top-14 h-[calc(100vh-3.5rem)]">
            <SidebarNav pages={pages} rooms={rooms} />
          </div>
        </aside>
        <main id="main" className="min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-8">
          <PageTransition>{children}</PageTransition>
        </main>
      </div>
    </div>
  );
}
