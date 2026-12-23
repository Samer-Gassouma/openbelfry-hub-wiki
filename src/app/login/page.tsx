import { Suspense } from "react";
import type { Metadata } from "next";

import { LoginClient } from "@/components/LoginClient";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in to the Valley of the Commons Hub Wiki with Google, email, or Belfry.",
};

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginClient />
    </Suspense>
  );
}
