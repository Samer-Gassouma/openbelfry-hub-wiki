import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "OpenBelfry Next.js Starter",
    template: "%s · OpenBelfry Starter",
  },
  description:
    "Sign in with Belfry using OAuth 2.0 + PKCE and export passes, profile, or all account data as CSV or JSON in one click.",
  applicationName: "OpenBelfry Next.js Starter",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f2ec" },
    { media: "(prefers-color-scheme: dark)", color: "#0d100f" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
