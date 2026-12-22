import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { HubNav } from "@/components/HubNav";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "OpenBelfry Hub Wiki",
    template: "%s · OpenBelfry Hub Wiki",
  },
  description:
    "Belfry-authenticated community hub wiki with a 3D spatial map, Qdrant semantic search, video highlights, and a Walk-and-Talk AI video-to-wiki pipeline.",
  applicationName: "OpenBelfry Hub Wiki",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#060a10",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <HubNav />
        {children}
      </body>
    </html>
  );
}
