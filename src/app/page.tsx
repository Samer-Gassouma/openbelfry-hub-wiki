import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { BrandMark } from "@/components/BrandMark";
import { DemoSignInButton } from "@/components/DemoSignInButton";
import { getActiveSession } from "@/lib/active-session";
import { getAuthErrorMessage, sanitizeErrorCode } from "@/lib/auth-errors";
import { fallbackBelfryDiscovery, resolveBelfryEndpoints } from "@/lib/belfry-auth";
import {
  DEFAULT_APP_URL,
  DEFAULT_BELFRY_DOMAIN,
  DEFAULT_CLIENT_ID,
  getPublicConfig,
  type PublicConfig,
} from "@/lib/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in with Belfry + 1-click data export",
  description:
    "A production-quality Next.js 15 starter for Sign in with Belfry (OAuth 2.0 + PKCE) and one-click CSV/JSON data export.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function loadLandingConfig(): { config: PublicConfig; configError: boolean } {
  try {
    return { config: getPublicConfig(), configError: false };
  } catch {
    return {
      config: {
        domain: DEFAULT_BELFRY_DOMAIN,
        appUrl: DEFAULT_APP_URL,
        callbackUrl: `${DEFAULT_APP_URL}/api/auth/callback`,
        demoEnabled: false,
        clientId: DEFAULT_CLIENT_ID,
      },
      configError: true,
    };
  }
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const { config, configError } = loadLandingConfig();

  const errorCode = sanitizeErrorCode(params.error);
  const errorMessage = getAuthErrorMessage(errorCode, config.domain);
  const signedOut = params.signed_out === "1";

  const cookieStore = await cookies();
  const session = getActiveSession(cookieStore);

  const discovery = fallbackBelfryDiscovery(config.domain);
  const endpoints = resolveBelfryEndpoints(discovery);

  const displayName =
    session?.profile.displayName || session?.profile.name || "your account";

  return (
    <div className="site-shell">
      <header className="site-header">
        <BrandMark />
        <nav className="site-nav" aria-label="Primary">
          <a href="#how-it-works">How it works</a>
          <a href="#approval">Approval</a>
          <a href="#export">Export</a>
          {session ? (
            <Link href="/dashboard" className="nav-cta">
              Dashboard
            </Link>
          ) : (
            <a href="/api/auth/login" className="nav-cta">
              Sign in
            </a>
          )}
        </nav>
      </header>

      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              OpenBelfry starter template
            </p>
            <h1 id="hero-title">
              Sign in with Belfry.
              <span className="accent">Take your data with you.</span>
            </h1>
            <p className="lead">
              A minimal Next.js 15 starter that turns a Belfry community account into
              an app session with OAuth 2.0 + PKCE, then exports passes, profile, or
              a flat table of everything as CSV or JSON in one click.
            </p>

            {configError ? (
              <div className="banner banner-error" role="alert">
                <strong>Configuration error</strong>
                <span>{getAuthErrorMessage("config_error", config.domain)}</span>
              </div>
            ) : null}

            {errorMessage ? (
              <div className="banner banner-error" role="alert">
                <strong>Sign-in notice</strong>
                <span>{errorMessage}</span>
                {errorCode ? <code className="banner-code">{errorCode}</code> : null}
              </div>
            ) : null}

            {signedOut && !errorMessage ? (
              <div className="banner banner-ok" role="status">
                <strong>Signed out</strong>
                <span>Your local session was cleared. See you next time.</span>
              </div>
            ) : null}

            <div className="cta-row">
              {session ? (
                <Link href="/dashboard" className="btn btn-primary btn-lg">
                  Open your dashboard
                  <ArrowIcon />
                </Link>
              ) : (
                <a href="/api/auth/login" className="btn btn-primary btn-lg">
                  Sign in with Belfry
                  <ArrowIcon />
                </a>
              )}
              {config.demoEnabled && !session ? <DemoSignInButton /> : null}
            </div>

            {session ? (
              <p className="session-hint">
                Signed in as <strong>{displayName}</strong>.{" "}
                <Link href="/dashboard" className="text-link">
                  Continue to your dashboard
                </Link>
                .
              </p>
            ) : (
              <ul className="cta-meta" aria-label="Starter highlights">
                <li>Authorization Code + PKCE (S256)</li>
                <li>HMAC-signed HttpOnly session</li>
                <li>RFC 4180 CSV &amp; JSON export</li>
              </ul>
            )}
          </div>

          <aside className="connect-card" aria-label="Configured Belfry connection">
            <div className="connect-card-head">
              <span className="terminal-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="connect-card-title">connection.json</span>
              <span className="status-pill status-on">
                <span className="status-dot" aria-hidden="true" />
                configured
              </span>
            </div>

            <dl className="connect-list">
              <div>
                <dt>domain</dt>
                <dd>{config.domain}</dd>
              </div>
              <div>
                <dt>client_id</dt>
                <dd>{config.clientId}</dd>
              </div>
              <div>
                <dt>authorize</dt>
                <dd>{endpoints.authorize}</dd>
              </div>
              <div>
                <dt>token</dt>
                <dd>{endpoints.token}</dd>
              </div>
              <div>
                <dt>callback</dt>
                <dd className="is-highlight">{config.callbackUrl}</dd>
              </div>
              <div>
                <dt>api base</dt>
                <dd>{endpoints.apiBase}</dd>
              </div>
              <div>
                <dt>pkce</dt>
                <dd>S256 · required</dd>
              </div>
            </dl>

            <div className="connect-card-foot">
              <span className="meta-label">Discovery</span>
              <code>https://{config.domain}/.well-known/belfry.json</code>
              <p>
                Defaults are shown here. Live endpoints are read from discovery at
                sign-in, with these values as the fallback.
              </p>
            </div>
          </aside>
        </section>

        <section id="how-it-works" className="section" aria-labelledby="how-title">
          <div className="section-heading">
            <p className="eyebrow">Protocol</p>
            <h2 id="how-title">Three hops from community account to app session.</h2>
            <p>
              No passwords stored, no client secret, and no third-party auth SDK. Just
              Belfry&apos;s OAuth 2.0 code flow with PKCE.
            </p>
          </div>

          <div className="steps-grid">
            <article className="step-card">
              <div className="step-top">
                <span className="step-num">01</span>
                <span className="step-icon" aria-hidden="true">
                  <KeyIcon />
                </span>
              </div>
              <h3>Redirect with PKCE</h3>
              <p>
                <code>GET /api/auth/login</code> generates a code verifier, its S256
                challenge, and a random state. The state and verifier ride in a signed
                HttpOnly cookie while the browser goes to{" "}
                <code>/connect/authorize</code>.
              </p>
              <div className="mini-code">
                <span>GET</span> /connect/authorize?code_challenge_method=S256
              </div>
            </article>

            <article className="step-card">
              <div className="step-top">
                <span className="step-num">02</span>
                <span className="step-icon" aria-hidden="true">
                  <ShieldIcon />
                </span>
              </div>
              <h3>Exchange &amp; seal</h3>
              <p>
                The callback checks state, posts the code and verifier to{" "}
                <code>/connect/token</code>, and receives a{" "}
                <code>bunker_url</code>, <code>pubkey</code>, and <code>npub</code>.
                Identity, passes, and discovery are sealed into{" "}
                <code>belfry_session</code>.
              </p>
              <div className="mini-code">
                <span>POST</span> /connect/token → bunker_url, pubkey, npub
              </div>
            </article>

            <article className="step-card">
              <div className="step-top">
                <span className="step-num">03</span>
                <span className="step-icon" aria-hidden="true">
                  <DownloadGlyph />
                </span>
              </div>
              <h3>Export in one click</h3>
              <p>
                The dashboard previews CSV or JSON live while you pick datasets and
                fields. Both download buttons hit{" "}
                <code>GET /api/belfry/export</code> for a real attachment response
                with <code>Cache-Control: no-store</code>.
              </p>
              <div className="mini-code">
                <span>GET</span> /api/belfry/export?format=csv&amp;dataset=all
              </div>
            </article>
          </div>
        </section>

        <section className="section split-grid" aria-label="Approval and export details">
          <article id="approval" className="panel info-panel">
            <div className="panel-kicker">Admin approval</div>
            <h2>Localhost callbacks are valid. The app still needs one approval.</h2>
            <p>
              Belfry identifies an app by its callback without query or fragment, and{" "}
              <code>http://localhost</code> and <code>http://127.0.0.1</code> are
              allowed for local development. The first sign-in from an unapproved app
              records a kind <strong>8550</strong> request on the community relay.
            </p>
            <ol className="ordered-list">
              <li>
                <span className="ordered-num">1</span>
                <div>
                  <strong>Start the sign-in.</strong> A member signs in at{" "}
                  <code>belfry.{config.domain}</code> with an e-mail code or passkey.
                  Until the app is approved, the page reports that the request is
                  pending.
                </div>
              </li>
              <li>
                <span className="ordered-num">2</span>
                <div>
                  <strong>A Belfry admin approves the app.</strong> The decision is a
                  kind <strong>8551</strong> event, cast from{" "}
                  <code>https://belfry.{config.domain}/apps</code>.
                </div>
              </li>
              <li>
                <span className="ordered-num">3</span>
                <div>
                  <strong>Sign in again.</strong> Belfry redirects to{" "}
                  <code>/api/auth/callback</code> with a code, and the token exchange
                  opens the session.
                </div>
              </li>
            </ol>
            <div className="callout">
              <strong>Before approval:</strong> use{" "}
              <em>Try Demo Session</em> to explore the dashboard, passes table, and
              export flow with realistic local data.
            </div>
          </article>

          <article id="export" className="panel info-panel">
            <div className="panel-kicker">Data export</div>
            <h2>One click out. Three datasets, your choice of fields.</h2>
            <p>
              Every export is built from the signed session and returned as an
              attachment. The preview in the browser calls the same formatter as the
              API route.
            </p>
            <ul className="feature-list">
              <li>
                <code>passes</code>
                <span>Pass ID, state, tier, start/end dates, payment, tokens.</span>
              </li>
              <li>
                <code>profile</code>
                <span>pubkey, npub, NIP-05, email, profile metadata, membership flags.</span>
              </li>
              <li>
                <code>all</code>
                <span>Profile columns repeated per pass in one flat, spreadsheet-ready table.</span>
              </li>
            </ul>
            <div className="code-strip">
              <span>GET</span>
              <code>
                /api/belfry/export?format=csv&amp;dataset=passes&amp;fields=id,state,tier
              </code>
            </div>
            <p className="fine-print">
              CSV follows RFC 4180 with CRLF endings and escaped commas, quotes, and
              newlines. JSON is pretty-printed. Your bunker URL is never exported.
            </p>
          </article>
        </section>
      </main>

      <footer className="site-footer">
        <BrandMark />
        <p>Next.js 15 · App Router · TypeScript · OAuth 2.0 + PKCE</p>
        <span className="footer-domain">Configured for {config.domain}</span>
      </footer>
    </div>
  );
}

function ArrowIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8h10" />
      <path d="m9 4 4 4-4 4" />
    </svg>
  );
}

function KeyIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="7" cy="10" r="3.25" />
      <path d="M10.25 10H17" />
      <path d="M14.5 10v2.5" />
      <path d="M17 10v2" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 2.5 16.5 5v4.5c0 4-2.7 6.8-6.5 8-3.8-1.2-6.5-4-6.5-8V5L10 2.5Z" />
      <path d="m7.25 10 1.9 1.9 3.6-3.8" />
    </svg>
  );
}

function DownloadGlyph() {
  return (
    <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v8.5" />
      <path d="m6.5 8.5 3.5 3.5 3.5-3.5" />
      <path d="M3.5 16h13" />
    </svg>
  );
}
