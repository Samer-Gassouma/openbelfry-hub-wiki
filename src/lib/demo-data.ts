import { fallbackBelfryDiscovery, normalizeDomain } from "./belfry-auth";
import { DEFAULT_BELFRY_DOMAIN } from "./config";
import type { NewBelfrySession } from "./types";

/** Demo identity. Public values only; the bunker URL is illustrative and grants no access. */
export const DEMO_PUBKEY = "7f3a9c2e5b1d8460a4c6e8f0b2d49715c3e5a7b9d1f204683a5c7e9b0d2f4a61";
export const DEMO_NPUB = "npub10uafctjmrkzxpfxxarct94yhzhp7tfae68eqg6p6t3lfkrf0ffss43mhjt";
export const DEMO_REMOTE_SIGNER_PUBKEY = "9b2d4f6a8c0e13579bdf2468ace013579bdf2468ace013579bdf2468ace01357";
export const DEMO_DISPLAY_NAME = "Avery Linden";

/** Builds a realistic, fully populated demo session for offline or pre-approval testing. */
export function createDemoSession(
  domainInput: string = DEFAULT_BELFRY_DOMAIN,
): NewBelfrySession {
  const domain = normalizeDomain(domainInput);
  const discovery = fallbackBelfryDiscovery(domain);
  discovery.name = domain === DEFAULT_BELFRY_DOMAIN ? "Valley of the Commons" : `${domain} (demo)`;
  discovery.nip05_domain = domain;
  discovery.relays = {
    community: `wss://relay.${domain}`,
    groups: `wss://groups-relay.${domain}`,
    signer: [`wss://bunker.${domain}`],
  };

  const nip05 = `avery@${domain}`;
  const bunkerUrl =
    `bunker://${DEMO_REMOTE_SIGNER_PUBKEY}` +
    `?relay=${encodeURIComponent(`wss://bunker.${domain}`)}` +
    "&secret=demo-only-not-a-real-credential";

  return {
    mode: "demo",
    pubkey: DEMO_PUBKEY,
    npub: DEMO_NPUB,
    bunkerUrl,
    nip05,
    member: true,
    steward: false,
    email: "avery@example.org",
    passes: [
      {
        id: 2041,
        state: "active",
        tier: "Steward Circle",
        date_start: "2026-01-01",
        date_end: "2026-12-31",
        payment: "paid",
        tokens: 240,
      },
      {
        id: 1187,
        state: "expired",
        tier: "Community",
        date_start: "2025-01-01",
        date_end: "2025-12-31",
        payment: "paid",
        tokens: 0,
      },
    ],
    profile: {
      name: "Avery Linden",
      displayName: DEMO_DISPLAY_NAME,
      about:
        "Community gardener, steward of the commons, and open-source tinkerer. Demo profile for the OpenBelfry Next.js starter.",
      picture: null,
      banner: null,
      website: `https://${domain}`,
      nip05,
      lud16: null,
    },
    discovery,
  };
}
