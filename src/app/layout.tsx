import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ThemeProvider } from "@/components/ThemeProvider";
import { ToastProvider } from "@/components/Toast";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "OpenBelfry Hub Wiki",
    template: "%s · OpenBelfry Hub Wiki",
  },
  description:
    "Community wiki for Hack the Hub — guides, spaces, equipment, activities, and house rules, with Belfry sign-in and semantic search.",
  applicationName: "OpenBelfry Hub Wiki",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

// Runs before paint so the stored theme is applied with zero flash.
const themeInitScript = `(function(){try{var t=localStorage.getItem('hub-wiki-theme');var m=window.matchMedia('(prefers-color-scheme: dark)').matches;var d=t==='dark'||((t!=='light'&&t!=='dark')&&m);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ThemeProvider>
          <ToastProvider>
            <a
              href="#main"
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground"
            >
              Skip to content
            </a>
            {children}
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
