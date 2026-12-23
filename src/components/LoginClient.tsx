"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";
import {
  ArrowLeft,
  Check,
  CircleAlert,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Mail,
  UserPlus,
} from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "./ui/card";
import { Input } from "./ui/input";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";

type EmailMode = "signin" | "signup";
type BusyAction = "google" | "email" | null;
type NoticeTone = "error" | "success" | "info";

interface Notice {
  tone: NoticeTone;
  message: string;
}

const NOTICE_CLASSES: Record<NoticeTone, string> = {
  error: "border-destructive/30 bg-destructive/10 text-destructive",
  success:
    "border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  info: "border-border bg-secondary text-secondary-foreground",
};

const SUPABASE_CALLBACK_PATH = "/api/auth/supabase/callback?next=/";

function friendlyAuthError(message: string): string {
  if (/email not confirmed/i.test(message)) {
    return "Your email isn’t confirmed yet. Check your inbox for the confirmation link, then sign in.";
  }
  if (/invalid login credentials/i.test(message)) {
    return "That email and password combination doesn’t match an account.";
  }
  if (/password should be at least/i.test(message)) {
    return "Choose a password with at least 6 characters.";
  }
  if (/user already registered/i.test(message)) {
    return "An account with this email already exists. Try signing in instead.";
  }
  return message;
}

function loginErrorNotice(code: string): Notice {
  switch (code) {
    case "supabase_callback_failed":
      return {
        tone: "error",
        message:
          "We couldn’t complete your Supabase sign-in. Please try again.",
      };
    case "access_denied":
      return {
        tone: "error",
        message: "Sign-in was cancelled or denied. Please try again.",
      };
    case "invalid_request":
      return {
        tone: "error",
        message: "The sign-in request was incomplete or invalid. Please try again.",
      };
    case "supabase_not_configured":
      return {
        tone: "error",
        message:
          "Supabase sign-in isn’t configured in this environment. Use Belfry sign-in below.",
      };
    default:
      return {
        tone: "error",
        message: "Sign-in failed. Please try again.",
      };
  }
}

function GoogleMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
    >
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.08.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28v-3.1H1.29A12 12 0 0 0 0 12c0 1.93.46 3.76 1.29 5.38l3.98-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.6 4.58 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.1C6.22 6.88 8.87 4.77 12 4.77z"
      />
    </svg>
  );
}

function OrDivider() {
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <span className="h-px flex-1 bg-border" />
      <span className="text-[11px] font-medium tracking-[0.16em] text-muted-foreground">
        or
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

function NoticeBox({ notice }: { notice: Notice }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm leading-relaxed",
        NOTICE_CLASSES[notice.tone],
      )}
    >
      {notice.tone === "error" ? (
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
      ) : notice.tone === "success" ? (
        <Check className="mt-0.5 size-4 shrink-0" />
      ) : (
        <Info className="mt-0.5 size-4 shrink-0" />
      )}
      <p className="min-w-0 flex-1">{notice.message}</p>
    </div>
  );
}

/**
 * Dual-auth sign-in card: Supabase (Google OAuth or email + password) and the
 * Belfry OIDC flow. Standalone page content for /login.
 */
export function LoginClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const errorCode = searchParams.get("error");
  const supabaseRef = useRef<ReturnType<typeof createBrowserClient> | null>(
    null,
  );
  const [mode, setMode] = useState<EmailMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [notice, setNotice] = useState<Notice | null>(() =>
    errorCode ? loginErrorNotice(errorCode) : null,
  );

  /** Lazily creates the browser client, returning null when env is missing. */
  function getSupabaseClient() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) return null;
    if (!supabaseRef.current) {
      try {
        supabaseRef.current = createBrowserClient(url, anonKey);
      } catch {
        return null;
      }
    }
    return supabaseRef.current;
  }

  async function finishSignIn() {
    try {
      const response = await fetch("/api/auth/supabase/sync", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        setNotice({
          tone: "error",
          message:
            data?.message ??
            "Signed in, but your hub profile could not be synced. Please try again.",
        });
        return;
      }
    } catch {
      setNotice({
        tone: "error",
        message:
          "Signed in, but your hub profile could not be synced. Please try again.",
      });
      return;
    }
    router.push("/");
    router.refresh();
  }

  async function handleGoogle() {
    if (busy) return;
    setNotice(null);
    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice({
        tone: "info",
        message:
          "Supabase sign-in isn’t configured in this environment. Use Belfry sign-in below.",
      });
      return;
    }
    setBusy("google");
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin + SUPABASE_CALLBACK_PATH,
        },
      });
      if (error) {
        setNotice({ tone: "error", message: friendlyAuthError(error.message) });
        setBusy(null);
      }
      // On success the browser is redirected to the OAuth provider.
    } catch {
      setNotice({
        tone: "error",
        message: "Could not start Google sign-in. Please try again.",
      });
      setBusy(null);
    }
  }

  async function handleEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setNotice(null);

    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice({
        tone: "info",
        message:
          "Supabase sign-in isn’t configured in this environment. Use Belfry sign-in below.",
      });
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setNotice({ tone: "error", message: "Enter your email address." });
      return;
    }
    if (!password) {
      setNotice({ tone: "error", message: "Enter your password." });
      return;
    }

    setBusy("email");
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setNotice({
            tone: "error",
            message: friendlyAuthError(error.message),
          });
          return;
        }
        await finishSignIn();
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          emailRedirectTo: window.location.origin + SUPABASE_CALLBACK_PATH,
        },
      });
      if (error) {
        setNotice({ tone: "error", message: friendlyAuthError(error.message) });
        return;
      }
      if (!data.session) {
        setNotice({
          tone: "success",
          message:
            "Account created. Check your inbox for a confirmation link, then sign in.",
        });
        setMode("signin");
        return;
      }
      await finishSignIn();
    } catch {
      setNotice({
        tone: "error",
        message: "Something went wrong. Please try again.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="absolute -top-44 left-1/2 h-[26rem] w-[44rem] -translate-x-1/2 rounded-full opacity-25 blur-3xl"
          style={{
            background: "radial-gradient(closest-side, var(--glow), transparent)",
          }}
        />
        <div
          className="absolute -right-24 -bottom-52 h-[24rem] w-[30rem] rounded-full opacity-20 blur-3xl"
          style={{
            background: "radial-gradient(closest-side, var(--sage), transparent)",
          }}
        />
      </div>

      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 text-sm font-semibold text-heading no-underline transition-colors hover:text-primary"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/valley-logo.png"
            alt="Valley of the Commons"
            className="size-8 shrink-0 rounded-md object-contain"
          />
          <span className="hidden items-center gap-1.5 whitespace-nowrap sm:flex">
            <span className="font-serif-display text-base tracking-tight">
              Valley of the Commons
            </span>
            <span className="rounded-full border border-border bg-sidebar px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Wiki
            </span>
          </span>
          <span className="font-serif-display text-base sm:hidden">
            Commons Hub
          </span>
        </Link>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-secondary-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Back to wiki
        </Link>
      </header>

      <main
        id="main"
        className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 sm:py-12"
      >
        <div className="w-full max-w-md">
          <Card className="gap-5 border-border/80 bg-card/95 py-6 shadow-[0_24px_60px_-32px_rgba(22,46,38,0.45)] backdrop-blur">
            <CardHeader className="items-center justify-items-center gap-1.5 px-6 text-center">
              <div className="mb-1 flex size-12 items-center justify-center rounded-2xl border border-border bg-secondary/70 shadow-xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/valley-logo.png" alt="" className="size-8 object-contain" />
              </div>
              <h1 className="font-serif-display text-2xl leading-tight text-heading">
                Welcome to the Commons Hub Wiki
              </h1>
              <CardDescription className="max-w-xs text-balance">
                Sign in to read, gather, and shape the shared knowledge of the
                Valley of the Commons.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4 px-6">
              <Button
                type="button"
                variant="outline"
                className="h-10 w-full justify-center gap-2 bg-card"
                onClick={() => void handleGoogle()}
                disabled={busy !== null}
              >
                {busy === "google" ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <GoogleMark />
                )}
                Continue with Google
              </Button>

              <OrDivider />

              <Tabs
                value={mode}
                onValueChange={(value) => {
                  if (value !== "signin" && value !== "signup") return;
                  setMode(value);
                  setNotice(null);
                }}
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="signin" disabled={busy !== null}>
                    Sign In
                  </TabsTrigger>
                  <TabsTrigger value="signup" disabled={busy !== null}>
                    Create Account
                  </TabsTrigger>
                </TabsList>

                <form
                  onSubmit={(event) => void handleEmail(event)}
                  className="mt-4 space-y-3"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="login-email"
                      className="text-sm font-medium text-foreground"
                    >
                      Email
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="login-email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        className="h-10 bg-background pl-9"
                        required
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="login-password"
                      className="text-sm font-medium text-foreground"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="login-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={
                          mode === "signin" ? "current-password" : "new-password"
                        }
                        placeholder={
                          mode === "signin"
                            ? "Your password"
                            : "At least 6 characters"
                        }
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        minLength={mode === "signup" ? 6 : undefined}
                        className="h-10 bg-background pr-10 pl-9"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                        className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-secondary-foreground"
                      >
                        {showPassword ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="h-10 w-full"
                    disabled={busy !== null}
                  >
                    {busy === "email" ? (
                      <Loader2 className="animate-spin" />
                    ) : mode === "signin" ? (
                      <LogIn />
                    ) : (
                      <UserPlus />
                    )}
                    {mode === "signin" ? "Sign In" : "Create Account"}
                  </Button>
                </form>
              </Tabs>

              {notice ? <NoticeBox notice={notice} /> : null}

              <OrDivider />

              <Button
                asChild
                variant="outline"
                className="h-10 w-full justify-center gap-2"
              >
                <a href="/api/auth/login">
                  <KeyRound />
                  Sign in with Belfry OIDC
                </a>
              </Button>

              <p className="flex items-start gap-2 rounded-lg bg-secondary/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>
                  New accounts start as{" "}
                  <span className="font-medium text-foreground">
                    view-only members
                  </span>
                  . An admin can grant editor permissions once you’re approved.
                </span>
              </p>
            </CardContent>
          </Card>

          <p className="mt-5 text-center text-xs text-muted-foreground">
            Commons Hub, Austria · Powered by OpenBelfry
          </p>
        </div>
      </main>
    </div>
  );
}
