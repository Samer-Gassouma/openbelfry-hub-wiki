import type { ReactNode } from "react";

import type { Room, WikiPage } from "@/lib/db";

import { PageTransition } from "./PageTransition";
import { PostJobsProvider } from "./PostJobsContext";
import { SidebarNav } from "./SidebarNav";
import { TopBar } from "./TopBar";
import { WikiChatWidget } from "./WikiChatWidget";

interface WikiShellProps {
  rooms: Room[];
  pages: WikiPage[];
  children: ReactNode;
}

/** Shared 3-column editorial shell: top bar, left navigation, and reading column. */
export function WikiShell({ rooms, pages, children }: WikiShellProps) {
  return (
    <PostJobsProvider>
      <div className="flex min-h-screen flex-col bg-background">
        <TopBar rooms={rooms} pages={pages} />
        <aside className="fixed bottom-0 left-0 top-14 z-30 hidden w-64 overflow-y-auto overscroll-contain border-r border-sidebar-border bg-sidebar lg:block">
          <SidebarNav pages={pages} rooms={rooms} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
          <main id="main" className="min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-8">
            <div className="mx-auto w-full max-w-[1200px]">
              <PageTransition>{children}</PageTransition>
            </div>
          </main>
          <footer className="border-t border-border/70 px-4 py-5 text-center text-xs text-muted-foreground sm:px-6 lg:px-8">
            Valley of the Commons · Commons Hub, Austria · Powered by OpenBelfry
          </footer>
        </div>
        <WikiChatWidget />
      </div>
    </PostJobsProvider>
  );
}
