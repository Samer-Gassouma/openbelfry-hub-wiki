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
        <div className="mx-auto flex w-full max-w-[1440px] flex-1">
          <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-[264px] shrink-0 self-start overflow-hidden border-r border-sidebar-border bg-sidebar lg:block">
            <div className="h-full min-w-0">
              <SidebarNav pages={pages} rooms={rooms} />
            </div>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <main id="main" className="min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-8">
              <PageTransition>{children}</PageTransition>
            </main>
            <footer className="border-t border-border/70 px-4 py-5 text-center text-xs text-muted-foreground sm:px-6 lg:px-8">
              Valley of the Commons · Commons Hub, Austria · Powered by OpenBelfry
            </footer>
          </div>
        </div>
        <WikiChatWidget />
      </div>
    </PostJobsProvider>
  );
}
