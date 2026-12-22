import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ThemeProvider } from "@/components/ThemeProvider";
import { ToastProvider } from "@/components/Toast";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Valley of the Commons Wiki",
    template: "%s · Valley of the Commons Wiki",
  },
  description:
    "The shared community wiki for Commons Hub, Austria (4 July - 5 September 2027) — guides, spaces, equipment, activities, and house rules for people thinking of coming and people already here.",
  applicationName: "Valley of the Commons Wiki",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fff8df" },
    { media: "(prefers-color-scheme: dark)", color: "#0d1915" },
  ],
};

// Runs before paint so the stored theme is applied with zero flash.
// Defaults to warm parchment light mode when no theme has been saved yet.
const themeInitScript = `(function(){try{var t=localStorage.getItem('hub-wiki-theme');var m=window.matchMedia('(prefers-color-scheme: dark)').matches;var d=t==='dark'||(t==='system'&&m);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}})();`;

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
