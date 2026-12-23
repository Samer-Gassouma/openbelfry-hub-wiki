import { NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";

import {
  createSupabaseServerClient,
  isSupabaseConfigured,
  requestCookieAdapter,
} from "@/lib/supabase/server";
import type { AuthProvider } from "@/lib/types";
import { upsertUserOnLogin } from "@/lib/users";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function providerFor(user: User): AuthProvider {
  const rawProvider = (user.app_metadata as Record<string, unknown> | undefined)?.provider;
  return rawProvider === "google" ? "supabase_google" : "supabase_email";
}

/**
 * POST /api/auth/supabase/sync
 *
 * Reads the current Supabase Auth session, upserts it into hub_users, and
 * returns the persisted user and role.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "supabase_not_configured", message: "Supabase Auth is not configured." },
      { status: 503, headers: NO_STORE },
    );
  }

  const supabase = createSupabaseServerClient(requestCookieAdapter(request));
  if (!supabase) {
    return NextResponse.json(
      { error: "supabase_not_configured", message: "Supabase Auth is not configured." },
      { status: 503, headers: NO_STORE },
    );
  }

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return NextResponse.json(
        { error: "unauthenticated", message: "Sign in with Supabase to continue." },
        { status: 401, headers: NO_STORE },
      );
    }
    const user = data.user;
    const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
    const name =
      (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
      (typeof metadata.name === "string" && metadata.name.trim()) ||
      user.email?.split("@")[0] ||
      "Member";
    const avatarUrl =
      (typeof metadata.avatar_url === "string" && metadata.avatar_url.trim()) ||
      (typeof metadata.picture === "string" && metadata.picture.trim()) ||
      null;

    const dbUser = await upsertUserOnLogin({
      id: user.id,
      email: user.email ?? null,
      name,
      avatarUrl,
      authProvider: providerFor(user),
      defaultRole: "member",
    });

    return NextResponse.json(
      { ok: true, user: dbUser, role: dbUser.role },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    console.error(
      "[auth/supabase/sync] sync failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "sync_failed", message: "Could not sync the Supabase Auth session." },
      { status: 500, headers: NO_STORE },
    );
  }
}
