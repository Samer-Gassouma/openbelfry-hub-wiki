import type { ReactNode } from "react";

import type { InventoryItem } from "@/lib/inventory";
import { cn } from "@/lib/utils";

/* Shared Valley of the Commons workshop palette */
const P = {
  forest: "#214e3f",
  forestMid: "#2f6b56",
  sage: "#60987e",
  terracotta: "#c0603f",
  terracottaDark: "#902f29",
  coral: "#f0a08f",
  brass: "#d9a441",
  brassLight: "#f6d58a",
  brassDark: "#9a6b22",
  slate: "#4a5c66",
  slateLight: "#7e929c",
  slateDark: "#2c3940",
  wood: "#b9804c",
  woodLight: "#d8a26b",
  woodDark: "#7a4d28",
  cream: "#fff8df",
  creamDark: "#e8d7ae",
  ink: "#1b2e26",
  emerald: "#2f9e74",
  amber: "#e8a23a",
  white: "#ffffff",
} as const;

type Illustration = ReactNode;

/* --------------------------------------------------------------------------
   Individual seeded-item illustrations (80 × 80 viewBox)
   -------------------------------------------------------------------------- */

const ARTWORKS: Record<string, Illustration> = {
  soldering: (
    <>
      <ellipse cx="40" cy="70" rx="30" ry="5" fill={P.ink} opacity="0.18" />
      {/* Control base */}
      <rect x="10" y="50" width="40" height="18" rx="4" fill={P.slate} />
      <rect x="10" y="50" width="40" height="6" rx="3" fill={P.slateLight} />
      <rect x="15" y="56" width="16" height="8" rx="2" fill={P.cream} />
      <rect x="17" y="59" width="12" height="2" rx="1" fill={P.terracotta} />
      <circle cx="38" cy="60" r="3.5" fill={P.brass} />
      <circle cx="44" cy="60" r="2" fill={P.creamDark} />
      {/* Iron stand coil */}
      <path
        d="M48 52c6-4 12-4 16 0l-2 6c-3-3-7-3-10 0z"
        fill={P.slateDark}
      />
      <path
        d="M52 45c5-2 10-3 15-6"
        stroke={P.slateDark}
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      {/* Iron */}
      <path
        d="M22 16l10-6 17 30-11 7z"
        fill={P.terracotta}
        stroke={P.terracottaDark}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M25 15l5-3 4 8-5 3z" fill={P.coral} opacity="0.7" />
      <path
        d="M49 40l7-4 8 14c1.5 2.5.5 5-2 6.5s-5 1-6.5-1.5z"
        fill={P.brass}
        stroke={P.brassDark}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M57 46l6-3.5" stroke={P.brassLight} strokeWidth="2" />
      {/* Tip */}
      <path
        d="M62 56l9 6"
        stroke={P.slateLight}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="72" cy="63" r="1.6" fill={P.cream} />
      <path
        d="M45 12c-3-3-2-7 1-9M51 13c-2-3-1-6 1-8"
        stroke={P.coral}
        strokeWidth="1.5"
        strokeLinecap="round"
        fill="none"
      />
    </>
  ),

  printer3d: (
    <>
      <ellipse cx="40" cy="71" rx="31" ry="5" fill={P.ink} opacity="0.18" />
      {/* Frame */}
      <path
        d="M12 66V16h8v42h40V16h8v50z"
        fill={P.slate}
        stroke={P.slateDark}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <rect x="12" y="14" width="8" height="6" rx="2" fill={P.slateLight} />
      <rect x="60" y="14" width="8" height="6" rx="2" fill={P.slateLight} />
      {/* Z screw + gantry */}
      <rect x="38" y="18" width="3" height="38" fill={P.slateLight} />
      <rect x="10" y="26" width="60" height="6" rx="2" fill={P.forest} />
      <rect x="12" y="27" width="56" height="2" fill={P.forestMid} />
      {/* Print head */}
      <rect x="33" y="21" width="14" height="12" rx="2" fill={P.terracotta} />
      <rect x="36" y="24" width="8" height="4" rx="1" fill={P.brassLight} />
      <path d="M40 33v6" stroke={P.brass} strokeWidth="2.4" strokeLinecap="round" />
      {/* Spool */}
      <circle cx="63" cy="20" r="10" fill={P.brass} />
      <circle cx="63" cy="20" r="6" fill={P.woodDark} />
      <circle cx="63" cy="20" r="2" fill={P.cream} />
      <path
        d="M55 14c-8 4-16 8-17 20"
        stroke={P.brassDark}
        strokeWidth="1.4"
        fill="none"
      />
      {/* Bed */}
      <rect x="18" y="56" width="44" height="6" rx="2" fill={P.creamDark} />
      <rect x="18" y="56" width="44" height="2" rx="1" fill={P.cream} />
      {/* Printed part */}
      <path
        d="M34 56V45h12v11z"
        fill={P.terracotta}
        opacity="0.85"
      />
      <path d="M36 45l4-6 4 6z" fill={P.terracottaDark} />
      <rect x="18" y="62" width="44" height="4" rx="1.5" fill={P.slateDark} />
    </>
  ),

  oscilloscope: (
    <>
      <ellipse cx="40" cy="70" rx="30" ry="5" fill={P.ink} opacity="0.18" />
      {/* Body */}
      <rect
        x="8"
        y="18"
        width="58"
        height="44"
        rx="5"
        fill={P.slate}
        stroke={P.slateDark}
        strokeWidth="1.5"
      />
      <rect x="8" y="18" width="58" height="7" rx="3" fill={P.slateLight} />
      {/* Screen */}
      <rect x="13" y="28" width="36" height="27" rx="3" fill="#163328" />
      <rect x="13" y="28" width="36" height="27" rx="3" fill="none" stroke={P.slateDark} strokeWidth="1.5" />
      <path
        d="M15 41h5l3-8 4 15 4-11 3 6 4-4h9"
        stroke={P.emerald}
        strokeWidth="1.8"
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path d="M15 36h34M15 46h34M25 30v23M35 30v23" stroke={P.sage} strokeWidth="0.5" opacity="0.4" />
      {/* Knobs */}
      <circle cx="57" cy="30" r="3.6" fill={P.brass} />
      <circle cx="57" cy="40" r="3.6" fill={P.brassLight} />
      <circle cx="57" cy="50" r="3" fill={P.creamDark} />
      <circle cx="64" cy="35" r="2" fill={P.terracotta} />
      <circle cx="64" cy="45" r="2" fill={P.cream} />
      {/* Probe cables */}
      <path
        d="M66 56c7 4 9 9 6 13"
        stroke={P.terracotta}
        strokeWidth="2.4"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M12 62c-4 3-5 6-3 9"
        stroke={P.brass}
        strokeWidth="2.4"
        fill="none"
        strokeLinecap="round"
      />
      <rect x="18" y="62" width="26" height="4" rx="2" fill={P.slateDark} />
    </>
  ),

  drill: (
    <>
      <ellipse cx="40" cy="70" rx="26" ry="5" fill={P.ink} opacity="0.18" />
      {/* Body */}
      <path
        d="M14 18h34c6 0 10 5 10 11v6c0 5-4 9-9 9H30l-4-8h-4l-3 30h-13l4-34c0-8 4-14 4-14z"
        fill={P.terracotta}
        stroke={P.terracottaDark}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M17 21h22c4 0 7 2 9 6H19z" fill={P.coral} opacity="0.55" />
      {/* Grip */}
      <path d="M18 40h14l-3 27H15z" fill={P.forest} />
      <path d="M20 46h9M19 52h9M18 58h9" stroke={P.forestMid} strokeWidth="1.2" />
      {/* Trigger */}
      <path d="M30 40l5 6" stroke={P.slateDark} strokeWidth="3" strokeLinecap="round" />
      {/* Chuck */}
      <rect x="56" y="26" width="11" height="16" rx="2" fill={P.slate} />
      <path d="M58 26v16M62 26v16M66 26v16" stroke={P.slateDark} strokeWidth="1" />
      <path d="M67 34h9" stroke={P.slateLight} strokeWidth="3.6" strokeLinecap="round" />
      <path d="M76 29l7 10M76 39l7-10" stroke={P.brass} strokeWidth="1.4" opacity="0.75" />
      {/* Battery foot */}
      <rect x="13" y="61" width="18" height="6" rx="2" fill={P.slateDark} />
      <circle cx="55" cy="43" r="2" fill={P.brassLight} />
    </>
  ),

  screwdrivers: (
    <>
      <ellipse cx="40" cy="70" rx="30" ry="5" fill={P.ink} opacity="0.18" />
      {/* Wood tray */}
      <path
        d="M8 48l12-8h44l10 8v12c0 3-2 5-5 5H13c-3 0-5-2-5-5z"
        fill={P.wood}
        stroke={P.woodDark}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M8 48h64v5H8z" fill={P.woodLight} />
      <rect x="14" y="56" width="50" height="5" rx="2" fill={P.slateDark} />
      {/* Screwdriver 1 */}
      <g transform="rotate(-8 26 40)">
        <path d="M23 20l6 0 2 18-10 0z" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.2" />
        <rect x="24" y="38" width="4" height="8" fill={P.slateLight} />
        <path d="M26 46v8" stroke={P.slateLight} strokeWidth="2.6" />
      </g>
      {/* Screwdriver 2 */}
      <g transform="rotate(-2 40 40)">
        <path d="M37 16l6 0 2 22-10 0z" fill={P.forest} stroke={P.forestMid} strokeWidth="1.2" />
        <path d="M38 18h4" stroke={P.sage} strokeWidth="1.4" />
        <rect x="38" y="38" width="4" height="9" fill={P.slateLight} />
        <path d="M40 47v8" stroke={P.slateLight} strokeWidth="2.8" />
        <path d="M38.5 55h3" stroke={P.slateDark} strokeWidth="1.4" />
      </g>
      {/* Screwdriver 3 */}
      <g transform="rotate(6 54 40)">
        <path d="M51 22l6 0 2 16-10 0z" fill={P.brass} stroke={P.brassDark} strokeWidth="1.2" />
        <path d="M51 25h6M51 29h6" stroke={P.brassDark} strokeWidth="1" />
        <rect x="52" y="38" width="4" height="8" fill={P.slateLight} />
        <path d="M54 46v8" stroke={P.slateLight} strokeWidth="2.4" />
      </g>
      {/* Bits */}
      <circle cx="63" cy="57.5" r="2.4" fill={P.cream} />
      <circle cx="56" cy="57.5" r="2.4" fill={P.brassLight} />
      <rect x="68" y="52" width="5" height="9" rx="1.5" fill={P.terracotta} />
    </>
  ),

  powerSupply: (
    <>
      <ellipse cx="40" cy="70" rx="31" ry="5" fill={P.ink} opacity="0.18" />
      {/* Chassis */}
      <rect
        x="7"
        y="20"
        width="66"
        height="42"
        rx="5"
        fill={P.slate}
        stroke={P.slateDark}
        strokeWidth="1.5"
      />
      <rect x="7" y="20" width="66" height="7" rx="3" fill={P.slateLight} />
      {/* Display */}
      <rect x="12" y="31" width="24" height="14" rx="2" fill={P.cream} />
      <text x="14.5" y="41.5" fontSize="9" fontFamily="monospace" fontWeight="700" fill={P.terracottaDark}>
        30.0
      </text>
      <rect x="39" y="31" width="18" height="14" rx="2" fill="#163328" />
      <text x="41" y="41" fontSize="7" fontFamily="monospace" fill={P.brassLight}>
        1.5A
      </text>
      {/* Vents */}
      <path d="M61 31h7M61 35h7M61 39h7" stroke={P.slateDark} strokeWidth="1.6" strokeLinecap="round" />
      {/* Dials */}
      <circle cx="20" cy="52" r="4.6" fill={P.brass} stroke={P.brassDark} strokeWidth="1.2" />
      <path d="M20 49v3" stroke={P.brassDark} strokeWidth="1.4" />
      <circle cx="34" cy="52" r="4.6" fill={P.brassLight} stroke={P.brassDark} strokeWidth="1.2" />
      <path d="M34 52l3-2" stroke={P.brassDark} strokeWidth="1.4" />
      {/* Terminals */}
      <circle cx="50" cy="52" r="4" fill={P.terracotta} />
      <circle cx="50" cy="52" r="1.5" fill={P.creamDark} />
      <circle cx="61" cy="52" r="4" fill={P.ink} />
      <circle cx="61" cy="52" r="1.5" fill={P.creamDark} />
      <circle cx="56" cy="43" r="1.8" fill={P.emerald} />
      {/* Leads */}
      <path d="M50 56c-2 8 6 8 10 10" stroke={P.terracotta} strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <path d="M61 56c2 7-3 8-7 10" stroke={P.ink} strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </>
  ),

  guitar: (
    <>
      <ellipse cx="40" cy="72" rx="24" ry="4" fill={P.ink} opacity="0.18" />
      {/* Neck */}
      <rect x="49" y="6" width="7" height="34" rx="2" fill={P.slateDark} transform="rotate(18 52 23)" />
      <rect x="52" y="5" width="10" height="8" rx="2" fill={P.woodDark} transform="rotate(18 56 10)" />
      {/* Pegs */}
      <g fill={P.brass}>
        <circle cx="62" cy="7" r="1.8" />
        <circle cx="66" cy="11" r="1.8" />
        <circle cx="69" cy="16" r="1.8" />
      </g>
      {/* Body */}
      <path
        d="M28 28c9 0 14 5 19 10 6 5 12 4 15 10 4 8-1 18-10 21-8 3-17 0-22-5-5 4-13 5-19 1-7-5-7-15-2-21 3-4 7-5 10-8 2-5 4-8 9-8z"
        fill={P.wood}
        stroke={P.woodDark}
        strokeWidth="1.8"
      />
      <path
        d="M17 43c4-4 11-4 15-1"
        stroke={P.woodLight}
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
        opacity="0.7"
      />
      {/* Sound hole + rosette */}
      <circle cx="34" cy="44" r="9" fill={P.woodDark} />
      <circle cx="34" cy="44" r="11" stroke={P.cream} strokeWidth="1.6" fill="none" />
      <circle cx="34" cy="44" r="7.5" fill="#3a2313" />
      {/* Bridge */}
      <rect x="20" y="59" width="18" height="5" rx="2" fill={P.slateDark} transform="rotate(-12 29 61)" />
      {/* Strings */}
      <path d="M24 61L59 9M27 62L62 10M30 63L65 12M33 64L68 14" stroke={P.cream} strokeWidth="0.7" opacity="0.9" />
      {/* Pickguard */}
      <path d="M40 52c6 0 9 5 6 10-2 3-7 3-9 0z" fill={P.terracotta} opacity="0.9" />
    </>
  ),

  midiKeyboard: (
    <>
      <ellipse cx="40" cy="70" rx="32" ry="5" fill={P.ink} opacity="0.18" />
      {/* Body */}
      <rect
        x="5"
        y="24"
        width="70"
        height="36"
        rx="5"
        fill={P.slate}
        stroke={P.slateDark}
        strokeWidth="1.5"
      />
      <rect x="5" y="24" width="70" height="8" rx="3" fill={P.slateLight} />
      {/* Pads / knobs */}
      <rect x="10" y="27" width="6" height="4" rx="1.5" fill={P.terracotta} />
      <rect x="18" y="27" width="6" height="4" rx="1.5" fill={P.brass} />
      <rect x="26" y="27" width="6" height="4" rx="1.5" fill={P.sage} />
      <circle cx="56" cy="29" r="2.6" fill={P.brass} />
      <circle cx="63" cy="29" r="2.6" fill={P.creamDark} />
      <circle cx="70" cy="29" r="2.6" fill={P.brassLight} />
      {/* Keys */}
      <rect x="9" y="36" width="62" height="20" rx="2" fill={P.cream} />
      <g stroke={P.slateLight} strokeWidth="0.9">
        <path d="M17 36v20M25 36v20M33 36v20M41 36v20M49 36v20M57 36v20M64 36v20" />
      </g>
      {/* Black keys */}
      <g fill={P.slateDark}>
        <rect x="14.5" y="36" width="5" height="12" rx="1" />
        <rect x="22.5" y="36" width="5" height="12" rx="1" />
        <rect x="38.5" y="36" width="5" height="12" rx="1" />
        <rect x="46.5" y="36" width="5" height="12" rx="1" />
        <rect x="54.5" y="36" width="5" height="12" rx="1" />
        <rect x="65" y="36" width="4" height="12" rx="1" />
      </g>
      {/* Sustain pedal */}
      <path d="M30 60v8h20v-8" stroke={P.slateDark} strokeWidth="2" fill="none" />
      <rect x="26" y="66" width="28" height="4" rx="2" fill={P.terracotta} />
    </>
  ),

  cajon: (
    <>
      <ellipse cx="40" cy="71" rx="26" ry="5" fill={P.ink} opacity="0.18" />
      {/* Box */}
      <rect x="17" y="14" width="46" height="52" rx="3" fill={P.wood} stroke={P.woodDark} strokeWidth="1.8" />
      <rect x="21" y="18" width="38" height="44" rx="2" fill={P.woodLight} />
      {/* Front plate */}
      <rect x="24" y="21" width="32" height="38" rx="2" fill={P.cream} stroke={P.creamDark} strokeWidth="1.2" />
      <path d="M24 30h32M24 40h32M24 50h32" stroke={P.creamDark} strokeWidth="0.8" />
      {/* Sound hole / snare corner */}
      <circle cx="52" cy="50" r="4" fill={P.woodDark} />
      <circle cx="52" cy="50" r="1.6" fill={P.ink} />
      {/* Side screws */}
      <g fill={P.slateDark}>
        <circle cx="20" cy="22" r="1.3" />
        <circle cx="20" cy="58" r="1.3" />
        <circle cx="60" cy="22" r="1.3" />
        <circle cx="60" cy="58" r="1.3" />
      </g>
      {/* Brushes */}
      <g transform="rotate(28 60 20)">
        <rect x="57" y="4" width="4" height="14" rx="2" fill={P.terracottaDark} />
        <rect x="57" y="17" width="4" height="7" fill={P.brassLight} />
      </g>
      <g transform="rotate(12 68 26)">
        <rect x="66" y="8" width="4" height="14" rx="2" fill={P.forest} />
        <rect x="66" y="21" width="4" height="7" fill={P.brassLight} />
      </g>
      <rect x="19" y="64" width="42" height="4" rx="2" fill={P.woodDark} />
    </>
  ),

  studioMic: (
    <>
      <ellipse cx="40" cy="72" rx="20" ry="4" fill={P.ink} opacity="0.18" />
      {/* Shock mount ring */}
      <ellipse cx="40" cy="44" rx="21" ry="15" fill="none" stroke={P.slate} strokeWidth="3" />
      <path d="M20 40l8 8M60 40l-8 8" stroke={P.slate} strokeWidth="2" />
      {/* Body */}
      <rect x="28" y="28" width="24" height="34" rx="9" fill={P.slate} stroke={P.slateDark} strokeWidth="1.5" />
      {/* Grille */}
      <path
        d="M28 38c0-11 5-18 12-18s12 7 12 18z"
        fill={P.brass}
        stroke={P.brassDark}
        strokeWidth="1.4"
      />
      <path d="M31 33h18M30 28h20M33 23l14 0M34 38h12" stroke={P.brassDark} strokeWidth="1" opacity="0.8" />
      <path d="M35 21c1 6 1 12 0 17M45 21c-1 6-1 12 0 17" stroke={P.slateDark} strokeWidth="1" opacity="0.7" />
      {/* Accent band */}
      <rect x="28" y="46" width="24" height="4" fill={P.brassDark} />
      <circle cx="40" cy="54" r="2" fill={P.emerald} />
      {/* Stand */}
      <rect x="37" y="62" width="6" height="6" fill={P.slateDark} />
      <rect x="26" y="66" width="28" height="3.5" rx="1.75" fill={P.ink} />
    </>
  ),

  wirelessMic: (
    <>
      <ellipse cx="40" cy="71" rx="31" ry="5" fill={P.ink} opacity="0.18" />
      {/* Receiver */}
      <rect x="7" y="14" width="30" height="28" rx="4" fill={P.slate} stroke={P.slateDark} strokeWidth="1.5" />
      <rect x="11" y="19" width="10" height="6" rx="1.5" fill="#163328" />
      <path d="M12 23l2-2 2 3 2-3 2 2" stroke={P.emerald} strokeWidth="1.2" fill="none" />
      <rect x="24" y="19" width="9" height="6" rx="1.5" fill="#163328" />
      <path d="M25 23l2-2 2 3 2-3" stroke={P.brassLight} strokeWidth="1.2" fill="none" />
      <circle cx="15" cy="33" r="3" fill={P.brass} />
      <circle cx="25" cy="33" r="3" fill={P.creamDark} />
      <path d="M20 42v12" stroke={P.slateDark} strokeWidth="2.4" />
      <rect x="12" y="54" width="16" height="10" rx="2" fill={P.slateDark} />
      {/* Transmitter 1 */}
      <rect x="43" y="10" width="13" height="24" rx="4" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.4" />
      <rect x="46" y="13" width="7" height="5" rx="1.5" fill={P.cream} />
      <circle cx="49.5" cy="24" r="1.6" fill={P.brassLight} />
      <path d="M49.5 34c0 8-4 10-2 16" stroke={P.terracottaDark} strokeWidth="1.6" fill="none" />
      <circle cx="46" cy="51" r="2.6" fill={P.ink} />
      {/* Transmitter 2 */}
      <rect x="59" y="14" width="13" height="24" rx="4" fill={P.forest} stroke={P.forestMid} strokeWidth="1.4" />
      <rect x="62" y="17" width="7" height="5" rx="1.5" fill={P.cream} />
      <circle cx="65.5" cy="28" r="1.6" fill={P.brassLight} />
      <path d="M65.5 38c0 7 3 9 1 15" stroke={P.forestMid} strokeWidth="1.6" fill="none" />
      <circle cx="69" cy="54" r="2.6" fill={P.ink} />
      {/* Lapel clip */}
      <path d="M34 34l4 4-4 4z" fill={P.brass} />
    </>
  ),

  audioInterface: (
    <>
      <ellipse cx="40" cy="69" rx="31" ry="5" fill={P.ink} opacity="0.18" />
      {/* Chassis */}
      <rect x="6" y="22" width="68" height="38" rx="6" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.6" />
      <rect x="6" y="22" width="68" height="8" rx="4" fill={P.coral} opacity="0.55" />
      {/* Inputs */}
      <circle cx="20" cy="42" r="7" fill={P.ink} />
      <circle cx="20" cy="42" r="4" fill={P.slateLight} />
      <circle cx="20" cy="42" r="1.5" fill={P.ink} />
      <circle cx="38" cy="42" r="7" fill={P.ink} />
      <circle cx="38" cy="42" r="4" fill={P.slateLight} />
      <circle cx="38" cy="42" r="1.5" fill={P.ink} />
      {/* Labels */}
      <rect x="15" y="50" width="10" height="3" rx="1.5" fill={P.cream} opacity="0.8" />
      <rect x="33" y="50" width="10" height="3" rx="1.5" fill={P.cream} opacity="0.8" />
      {/* Gain knobs */}
      <circle cx="56" cy="36" r="4.5" fill={P.brass} stroke={P.brassDark} strokeWidth="1.2" />
      <circle cx="68" cy="36" r="4.5" fill={P.brassLight} stroke={P.brassDark} strokeWidth="1.2" />
      <path d="M56 33v3M68 33v3" stroke={P.brassDark} strokeWidth="1.3" />
      {/* Meters + 48V */}
      <rect x="52" y="45" width="9" height="4" rx="1.5" fill="#163328" />
      <rect x="53" y="46" width="4" height="2" fill={P.emerald} />
      <rect x="64" y="45" width="9" height="4" rx="1.5" fill="#163328" />
      <rect x="65" y="46" width="5" height="2" fill={P.brassLight} />
      <circle cx="57" cy="54" r="2.2" fill={P.terracottaDark} />
      <circle cx="65" cy="54" r="2" fill={P.cream} />
      {/* USB cable */}
      <path d="M74 46c5 3 5 10 1 13" stroke={P.slateDark} strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </>
  ),

  espresso: (
    <>
      <ellipse cx="40" cy="71" rx="31" ry="5" fill={P.ink} opacity="0.18" />
      {/* Body */}
      <rect x="10" y="14" width="54" height="48" rx="5" fill={P.slate} stroke={P.slateDark} strokeWidth="1.6" />
      <rect x="10" y="14" width="54" height="9" rx="4" fill={P.slateLight} />
      {/* Cup rail */}
      <rect x="12" y="14" width="50" height="3" fill={P.brass} />
      {/* Gauge */}
      <circle cx="25" cy="32" r="6" fill={P.cream} stroke={P.brassDark} strokeWidth="1.6" />
      <path d="M25 32l3-3" stroke={P.terracottaDark} strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="25" cy="32" r="1" fill={P.ink} />
      {/* Indicator LEDs */}
      <circle cx="39" cy="28" r="2" fill={P.emerald} />
      <circle cx="45" cy="28" r="2" fill={P.brassLight} />
      <rect x="38" y="34" width="14" height="4" rx="2" fill={P.brass} />
      {/* Group head + portafilter */}
      <rect x="38" y="42" width="14" height="7" rx="2" fill={P.brass} stroke={P.brassDark} strokeWidth="1.2" />
      <rect x="32" y="47" width="26" height="5" rx="2" fill={P.slateDark} />
      <path d="M58 49h13" stroke={P.woodDark} strokeWidth="4" strokeLinecap="round" />
      <path d="M58 49h13" stroke={P.wood} strokeWidth="2" strokeLinecap="round" />
      {/* Steam wand */}
      <path d="M66 26c5 8 5 20 3 27" stroke={P.slateDark} strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <circle cx="68.5" cy="53" r="1.8" fill={P.slateLight} />
      {/* Drip tray */}
      <rect x="10" y="58" width="54" height="5" rx="2" fill={P.slateDark} />
      <path d="M14 60.5h46" stroke={P.slateLight} strokeWidth="1" strokeDasharray="2 2" />
      {/* Cup */}
      <path d="M19 58V51c0-2 1-3 3-3h10c2 0 3 1 3 3v7z" fill={P.cream} />
      <path d="M35 50h3c2 0 2 5 0 5h-3" stroke={P.cream} strokeWidth="1.4" fill="none" />
      <path d="M37 42c-1-3 1-4 0-7M42 44c-1-3 1-4 0-7" stroke={P.cream} strokeWidth="1.4" strokeLinecap="round" fill="none" opacity="0.85" />
    </>
  ),

  grinder: (
    <>
      <ellipse cx="40" cy="71" rx="27" ry="5" fill={P.ink} opacity="0.18" />
      {/* Base */}
      <path d="M20 46h40l4 18c0 3-2 5-5 5H21c-3 0-5-2-5-5z" fill={P.slate} stroke={P.slateDark} strokeWidth="1.6" />
      <rect x="14" y="62" width="52" height="5" rx="2" fill={P.slateDark} />
      <circle cx="50" cy="53" r="3.4" fill={P.brass} />
      <path d="M50 50v3" stroke={P.brassDark} strokeWidth="1.2" />
      {/* Chute + grounds */}
      <rect x="27" y="42" width="26" height="6" rx="2" fill={P.slateDark} />
      <path d="M32 50c0 5 16 5 16 0" fill={P.woodDark} />
      {/* Hopper */}
      <path d="M24 14h32l-6 28H30z" fill={P.cream} opacity="0.45" stroke={P.slateLight} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M30 28h20l-3 14H33z" fill={P.woodDark} />
      {/* Beans */}
      <g fill={P.woodDark}>
        <ellipse cx="33" cy="25" rx="3" ry="2" transform="rotate(-20 33 25)" />
        <ellipse cx="40" cy="23" rx="3" ry="2" transform="rotate(15 40 23)" />
        <ellipse cx="47" cy="25" rx="3" ry="2" transform="rotate(-10 47 25)" />
        <ellipse cx="36" cy="30" rx="3" ry="2" transform="rotate(20 36 30)" />
        <ellipse cx="44" cy="30" rx="3" ry="2" transform="rotate(-25 44 30)" />
      </g>
      <g stroke={P.creamDark} strokeWidth="0.8">
        <path d="M31 25c1.5-1 3-1 4.5 0M38 23c1.5-1 3-1 4.5 0M45 25c1.5-1 3-1 4.5 0" />
      </g>
      {/* Hopper lid */}
      <rect x="21" y="9" width="38" height="6" rx="3" fill={P.brass} stroke={P.brassDark} strokeWidth="1.2" />
      <circle cx="40" cy="12" r="2" fill={P.brassLight} />
      {/* Spout */}
      <path d="M44 54l4 8h-8l2-8z" fill={P.woodDark} />
      <circle cx="44" cy="64" r="1.6" fill={P.woodDark} />
      <circle cx="48" cy="66" r="1.3" fill={P.woodDark} />
    </>
  ),

  milkPitchers: (
    <>
      <ellipse cx="40" cy="70" rx="29" ry="5" fill={P.ink} opacity="0.18" />
      {/* Big pitcher */}
      <path
        d="M14 22h28l-3 38c0 3-3 5-6 5H23c-3 0-6-2-6-5z"
        fill={P.slateLight}
        stroke={P.slate}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M17 25h9l-1 30h-7z" fill={P.white} opacity="0.35" />
      <path d="M14 22l-3 6h34l-3-6z" fill={P.slate} />
      <path d="M42 30c7 0 8 14 0 15" stroke={P.slate} strokeWidth="3" fill="none" />
      {/* Milk surface */}
      <ellipse cx="28" cy="45" rx="10" ry="3" fill={P.cream} opacity="0.7" />
      {/* Small pitcher */}
      <path
        d="M46 34h18l-2 24c0 2-2 4-4 4H52c-2 0-4-2-4-4z"
        fill={P.slateLight}
        stroke={P.slate}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M48 36h6l-1 20h-4z" fill={P.white} opacity="0.35" />
      <path d="M46 34l-2 5h22l-2-5z" fill={P.slate} />
      <path d="M64 39c4 1 4 10 0 11" stroke={P.slate} strokeWidth="2.6" fill="none" />
      <ellipse cx="55" cy="50" rx="6" ry="2" fill={P.cream} opacity="0.7" />
      {/* Steam */}
      <path d="M27 15c-2-3 1-4 0-7M35 15c-2-3 1-4 0-7" stroke={P.sage} strokeWidth="1.5" strokeLinecap="round" fill="none" />
      <path d="M54 26c-1-2 1-3 0-5" stroke={P.sage} strokeWidth="1.3" strokeLinecap="round" fill="none" />
    </>
  ),

  induction: (
    <>
      <ellipse cx="40" cy="68" rx="33" ry="5" fill={P.ink} opacity="0.18" />
      {/* Glass top */}
      <rect x="4" y="30" width="72" height="34" rx="5" fill={P.slateDark} stroke={P.ink} strokeWidth="1.6" />
      <rect x="7" y="33" width="66" height="4" rx="2" fill={P.slateLight} opacity="0.45" />
      {/* Burner rings */}
      <circle cx="24" cy="49" r="11" fill="none" stroke={P.terracotta} strokeWidth="2.4" />
      <circle cx="24" cy="49" r="6.5" fill="none" stroke={P.terracotta} strokeWidth="1.6" strokeDasharray="3 3" />
      <circle cx="56" cy="49" r="11" fill="none" stroke={P.brass} strokeWidth="2.4" />
      <circle cx="56" cy="49" r="6.5" fill="none" stroke={P.brass} strokeWidth="1.6" strokeDasharray="3 3" />
      {/* Pot */}
      <rect x="15" y="20" width="34" height="22" rx="3" fill={P.slate} stroke={P.slateDark} strokeWidth="1.6" />
      <rect x="15" y="20" width="34" height="6" rx="3" fill={P.slateLight} />
      <path d="M49 26h12" stroke={P.slateDark} strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="32" cy="20" rx="17" ry="4" fill={P.creamDark} />
      <path d="M25 18c-2-3 1-4 0-7M33 17c-2-3 1-4 0-7M41 18c-2-3 1-4 0-7" stroke={P.cream} strokeWidth="1.6" strokeLinecap="round" fill="none" />
      {/* Controls */}
      <circle cx="14" cy="59" r="2" fill={P.emerald} />
      <circle cx="22" cy="59" r="2" fill={P.creamDark} />
      <path d="M58 59h12M58 61.5h9" stroke={P.creamDark} strokeWidth="1.5" strokeLinecap="round" />
    </>
  ),

  knifeRoll: (
    <>
      <ellipse cx="40" cy="71" rx="29" ry="5" fill={P.ink} opacity="0.18" />
      {/* Rolled canvas */}
      <path
        d="M14 26l44-12c6-1 11 3 12 8 1 6-2 10-8 12L20 46z"
        fill={P.terracotta}
        stroke={P.terracottaDark}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M14 26l2 20c0 4 3 6 7 5L66 38" fill={P.terracottaDark} opacity="0.55" />
      {/* Stitch lines */}
      <path
        d="M22 26l2 16M32 23l2 15M44 20l2 14M55 16l2 13"
        stroke={P.cream}
        strokeWidth="1"
        strokeDasharray="2 2"
        opacity="0.7"
      />
      {/* Handle tie */}
      <path d="M64 26c7-2 10 4 7 8-2 3-7 2-9-1" stroke={P.brass} strokeWidth="2.6" fill="none" strokeLinecap="round" />
      {/* Knives poking out */}
      <g>
        <path d="M30 27l-2-16 6-1 3 15z" fill={P.slateLight} stroke={P.slate} strokeWidth="1.2" />
        <rect x="28" y="24" width="9" height="5" rx="1.5" fill={P.woodDark} transform="rotate(-8 32 26)" />
        <path d="M42 23l2-17 6 1-2 15z" fill={P.slateLight} stroke={P.slate} strokeWidth="1.2" />
        <rect x="42" y="21" width="9" height="5" rx="1.5" fill={P.woodDark} transform="rotate(-10 46 23)" />
        <path d="M53 20l5-12 5 2-5 11z" fill={P.cream} stroke={P.creamDark} strokeWidth="1.2" />
        <path d="M57 8c1-3 4-4 6-2" stroke={P.brass} strokeWidth="2" fill="none" strokeLinecap="round" />
      </g>
      {/* Pocket + tag */}
      <rect x="18" y="36" width="16" height="7" rx="2" fill={P.woodDark} transform="rotate(-14 26 40)" />
      <circle cx="31" cy="44" r="2" fill={P.brassLight} />
    </>
  ),

  projector: (
    <>
      <ellipse cx="40" cy="68" rx="28" ry="5" fill={P.ink} opacity="0.18" />
      {/* Light beam */}
      <path d="M58 34l17-9v18l-17-3z" fill={P.brassLight} opacity="0.55" />
      <path d="M59 36l14-6v10l-14-1z" fill={P.cream} opacity="0.6" />
      {/* Body */}
      <rect x="8" y="26" width="52" height="32" rx="6" fill={P.slate} stroke={P.slateDark} strokeWidth="1.6" />
      <rect x="8" y="26" width="52" height="8" rx="4" fill={P.slateLight} />
      <rect x="12" y="48" width="16" height="3" rx="1.5" fill={P.slateDark} />
      <path d="M12 54h10" stroke={P.slateDark} strokeWidth="2" strokeLinecap="round" />
      {/* Lens */}
      <circle cx="53" cy="40" r="12" fill={P.slateDark} />
      <circle cx="53" cy="40" r="9" fill={P.brass} />
      <circle cx="53" cy="40" r="6" fill={P.forest} />
      <circle cx="51" cy="38" r="2" fill={P.cream} opacity="0.8" />
      {/* Feet */}
      <rect x="16" y="58" width="9" height="4" rx="2" fill={P.ink} />
      <rect x="42" y="58" width="9" height="4" rx="2" fill={P.ink} />
      {/* Vent slots */}
      <path d="M20 31h20M20 34h14" stroke={P.slateDark} strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="38" cy="42" r="2" fill={P.terracotta} />
    </>
  ),

  tripodRingLight: (
    <>
      <ellipse cx="40" cy="72" rx="25" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Ring light */}
      <circle cx="40" cy="27" r="18" fill="none" stroke={P.brass} strokeWidth="6" />
      <circle cx="40" cy="27" r="18" fill="none" stroke={P.cream} strokeWidth="2.5" />
      <circle cx="40" cy="27" r="18" fill="none" stroke={P.brassLight} strokeWidth="1" opacity="0.9" />
      {/* Glow rays */}
      <g stroke={P.brassLight} strokeWidth="1.5" strokeLinecap="round" opacity="0.8">
        <path d="M40 2v4M19 9l3 3M61 9l-3 3M14 27h4M66 27h-4M12 15l3 2M68 15l-3 2" />
      </g>
      {/* Phone mount */}
      <rect x="34" y="20" width="12" height="15" rx="2.5" fill={P.slate} stroke={P.slateDark} strokeWidth="1.4" />
      <rect x="36.5" y="22.5" width="7" height="10" rx="1" fill={P.slateLight} />
      <circle cx="40" cy="30" r="1.5" fill={P.terracotta} />
      {/* Stand */}
      <rect x="38" y="45" width="4" height="13" fill={P.slateDark} />
      <circle cx="40" cy="45" r="3" fill={P.brass} />
      <path d="M40 58L24 70M40 58L56 70M40 58v12" stroke={P.slate} strokeWidth="3" strokeLinecap="round" />
      <circle cx="40" cy="58" r="3" fill={P.brassDark} />
      <path d="M29 66h6M45 66h6" stroke={P.terracotta} strokeWidth="2" strokeLinecap="round" />
    </>
  ),

  paSpeaker: (
    <>
      <ellipse cx="40" cy="72" rx="27" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Cabinet */}
      <rect x="16" y="8" width="48" height="60" rx="5" fill={P.forest} stroke={P.ink} strokeWidth="1.8" />
      <rect x="20" y="12" width="40" height="52" rx="3" fill={P.forestMid} />
      <rect x="20" y="12" width="40" height="52" rx="3" fill="none" stroke={P.sage} strokeWidth="1" opacity="0.6" />
      {/* Horn / tweeter */}
      <rect x="27" y="17" width="26" height="12" rx="3" fill={P.slateDark} />
      <path d="M31 23h18" stroke={P.slateLight} strokeWidth="2.4" />
      {/* Woofer */}
      <circle cx="40" cy="47" r="14" fill={P.slateDark} />
      <circle cx="40" cy="47" r="11" fill={P.slate} />
      <circle cx="40" cy="47" r="7" fill={P.slateDark} />
      <circle cx="40" cy="47" r="3" fill={P.brass} />
      <circle cx="40" cy="47" r="1.2" fill={P.cream} />
      {/* Accents */}
      <rect x="22" y="60" width="8" height="2.5" rx="1.25" fill={P.brass} />
      <circle cx="58" cy="61" r="1.6" fill={P.brassLight} />
      {/* Handle + wheels */}
      <path d="M32 8c0-4 16-4 16 0" stroke={P.ink} strokeWidth="3" fill="none" />
      <circle cx="24" cy="69" r="4" fill={P.ink} />
      <circle cx="56" cy="69" r="4" fill={P.ink} />
      <circle cx="24" cy="69" r="1.4" fill={P.slateLight} />
      <circle cx="56" cy="69" r="1.4" fill={P.slateLight} />
    </>
  ),

  captureCard: (
    <>
      <ellipse cx="40" cy="67" rx="28" ry="5" fill={P.ink} opacity="0.18" />
      {/* Card */}
      <rect x="8" y="24" width="64" height="36" rx="6" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.6" />
      <rect x="8" y="24" width="64" height="8" rx="4" fill={P.coral} opacity="0.5" />
      {/* Chip / vents */}
      <rect x="14" y="36" width="16" height="11" rx="2" fill={P.brass} stroke={P.brassDark} strokeWidth="1" />
      <path d="M18 36v11M24 36v11M14 41h16" stroke={P.brassDark} strokeWidth="0.9" />
      {/* HDMI port */}
      <rect x="36" y="39" width="14" height="9" rx="2" fill={P.slateDark} stroke={P.creamDark} strokeWidth="1.2" />
      <rect x="39" y="42" width="8" height="3" fill={P.slateLight} />
      {/* USB-C */}
      <rect x="57" y="41" width="11" height="5" rx="2.5" fill={P.slateDark} />
      <rect x="59" y="42" width="7" height="3" rx="1.5" fill={P.brassLight} />
      {/* LEDs */}
      <circle cx="58" cy="33" r="2" fill={P.emerald} />
      <circle cx="64" cy="33" r="2" fill={P.brassLight} />
      {/* Cables */}
      <path d="M74 43c6 1 6 8 2 11-3 2-2 6 2 6" stroke={P.slateDark} strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M43 48c0 8-4 10-8 12" stroke={P.slateDark} strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <rect x="30" y="60" width="10" height="5" rx="1.5" fill={P.slate} />
      <rect x="68" y="58" width="10" height="5" rx="1.5" fill={P.slate} />
    </>
  ),

  trekkingPoles: (
    <>
      <ellipse cx="40" cy="72" rx="27" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Crossed poles */}
      <g transform="rotate(14 40 40)">
        <rect x="29" y="6" width="5" height="18" rx="2" fill={P.wood} />
        <path d="M29 10h5M29 14h5" stroke={P.woodDark} strokeWidth="1" />
        <rect x="30.5" y="24" width="2" height="34" fill={P.slateLight} />
        <rect x="30" y="34" width="3" height="5" fill={P.slateDark} />
        <rect x="30" y="44" width="3" height="5" fill={P.slateDark} />
        <ellipse cx="31.5" cy="57" rx="6" ry="2.2" fill={P.slateDark} />
        <path d="M31.5 59v9" stroke={P.slateLight} strokeWidth="2" />
        <circle cx="31.5" cy="69" r="2" fill={P.terracotta} />
        {/* Wrist strap */}
        <path d="M29 11c-7 1-8 9-3 11" stroke={P.forest} strokeWidth="2" fill="none" strokeLinecap="round" />
      </g>
      <g transform="rotate(-14 40 40)">
        <rect x="46" y="6" width="5" height="18" rx="2" fill={P.wood} />
        <path d="M46 10h5M46 14h5" stroke={P.woodDark} strokeWidth="1" />
        <rect x="47.5" y="24" width="2" height="34" fill={P.slateLight} />
        <rect x="47" y="34" width="3" height="5" fill={P.slateDark} />
        <rect x="47" y="44" width="3" height="5" fill={P.slateDark} />
        <ellipse cx="48.5" cy="57" rx="6" ry="2.2" fill={P.slateDark} />
        <path d="M48.5 59v9" stroke={P.slateLight} strokeWidth="2" />
        <circle cx="48.5" cy="69" r="2" fill={P.terracotta} />
        <path d="M51 11c7 1 8 9 3 11" stroke={P.forest} strokeWidth="2" fill="none" strokeLinecap="round" />
      </g>
      <path d="M40 30l6-4-2 8 5 5-8-1-4 6-1-7-5-3 7-1z" fill={P.terracotta} opacity="0.9" />
    </>
  ),

  headlamp: (
    <>
      <ellipse cx="40" cy="68" rx="27" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Strap */}
      <path
        d="M14 32c0-12 12-20 26-20s26 8 26 20c0 8-8 14-18 15H32c-10-1-18-7-18-15z"
        fill={P.forest}
        stroke={P.forestMid}
        strokeWidth="2"
      />
      <path d="M20 34h40" stroke={P.sage} strokeWidth="1.4" strokeDasharray="3 3" opacity="0.7" />
      {/* Lamp housing */}
      <rect x="26" y="22" width="30" height="24" rx="7" fill={P.slate} stroke={P.slateDark} strokeWidth="1.6" />
      <rect x="26" y="22" width="30" height="7" rx="3.5" fill={P.slateLight} />
      {/* Lens */}
      <circle cx="43" cy="39" r="8" fill={P.brass} stroke={P.brassDark} strokeWidth="1.4" />
      <circle cx="43" cy="39" r="5" fill={P.cream} />
      <circle cx="41.5" cy="37.5" r="1.8" fill={P.white} />
      {/* Beam */}
      <path d="M52 35l19-6v14l-19-2z" fill={P.brassLight} opacity="0.5" />
      {/* Red mode button */}
      <circle cx="31" cy="35" r="2" fill={P.terracotta} />
      <circle cx="31" cy="41" r="1.6" fill={P.brassLight} />
      {/* Battery pack */}
      <rect x="32" y="52" width="18" height="12" rx="3" fill={P.slateDark} />
      <rect x="35" y="55" width="12" height="3" rx="1.5" fill={P.emerald} />
      <circle cx="35" cy="60" r="1.4" fill={P.brass} />
      <path d="M41 46v6" stroke={P.slateDark} strokeWidth="2.4" />
    </>
  ),

  firstAid: (
    <>
      <ellipse cx="40" cy="70" rx="30" ry="5" fill={P.ink} opacity="0.18" />
      {/* Handle */}
      <path d="M28 18c0-6 24-6 24 0" stroke={P.slateDark} strokeWidth="4" fill="none" strokeLinecap="round" />
      {/* Bag */}
      <rect x="10" y="20" width="60" height="44" rx="8" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.8" />
      <rect x="10" y="20" width="60" height="8" rx="4" fill={P.coral} opacity="0.5" />
      {/* Zipper */}
      <path d="M14 30h52" stroke={P.creamDark} strokeWidth="2" strokeDasharray="3 2" />
      <circle cx="34" cy="30" r="2.2" fill={P.brass} />
      {/* White cross */}
      <rect x="35" y="37" width="10" height="24" rx="2" fill={P.cream} />
      <rect x="28" y="44" width="24" height="10" rx="2" fill={P.cream} />
      {/* Side pocket */}
      <rect x="15" y="44" width="10" height="14" rx="2" fill={P.terracottaDark} opacity="0.55" />
      <rect x="55" y="44" width="10" height="14" rx="2" fill={P.terracottaDark} opacity="0.55" />
      <path d="M17 49h6M57 49h6" stroke={P.cream} strokeWidth="1.2" opacity="0.7" />
      {/* Stitching */}
      <rect x="13" y="26" width="54" height="35" rx="6" fill="none" stroke={P.cream} strokeWidth="1" strokeDasharray="2.5 2.5" opacity="0.45" />
    </>
  ),

  hammock: (
    <>
      <ellipse cx="40" cy="71" rx="31" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Posts / trunks */}
      <rect x="7" y="16" width="6" height="48" rx="2" fill={P.woodDark} />
      <rect x="67" y="16" width="6" height="48" rx="2" fill={P.woodDark} />
      <path d="M8 24h4M68 30h4" stroke={P.wood} strokeWidth="2" />
      {/* Straps */}
      <path d="M12 22c8 4 14 8 20 12M68 22c-8 4-14 8-20 12" stroke={P.brass} strokeWidth="3" fill="none" strokeLinecap="round" />
      <circle cx="13" cy="22" r="2.4" fill={P.brassDark} />
      <circle cx="67" cy="22" r="2.4" fill={P.brassDark} />
      {/* Hammock body */}
      <path
        d="M31 33c8 8 10 8 18 0 6 10 5 20-4 25-3 1.5-7 1.5-10 0-9-5-10-15-4-25z"
        fill={P.forest}
        stroke={P.forestMid}
        strokeWidth="1.6"
      />
      <path
        d="M34 35c4 4 8 4 12 0 3 8 3 15-2 20-3 1-5 1-8 0-5-5-5-12-2-20z"
        fill={P.cream}
        opacity="0.9"
      />
      <path d="M33 43h14M32 49h16M34 55h12" stroke={P.sage} strokeWidth="2.2" />
      {/* Carabiners */}
      <ellipse cx="30" cy="33" rx="2.5" ry="4" fill="none" stroke={P.brassLight} strokeWidth="1.8" />
      <ellipse cx="50" cy="33" rx="2.5" ry="4" fill="none" stroke={P.brassLight} strokeWidth="1.8" />
      {/* Grass */}
      <path d="M4 64h12M64 64h12" stroke={P.sage} strokeWidth="2" strokeLinecap="round" />
    </>
  ),

  bikeStand: (
    <>
      <ellipse cx="40" cy="72" rx="29" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Tripod base */}
      <path d="M40 50L20 68M40 50l20 18M40 50v20" stroke={P.slate} strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="20" cy="68" r="3" fill={P.ink} />
      <circle cx="60" cy="68" r="3" fill={P.ink} />
      <circle cx="40" cy="70" r="2.6" fill={P.ink} />
      {/* Pole */}
      <rect x="37.5" y="14" width="5" height="38" rx="2" fill={P.slate} />
      <rect x="37.5" y="14" width="2" height="38" fill={P.slateLight} />
      {/* Clamp head */}
      <circle cx="40" cy="14" r="6" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.4" />
      <circle cx="40" cy="14" r="2.4" fill={P.cream} />
      {/* Bicycle silhouette clamped */}
      <g strokeLinecap="round">
        <circle cx="28" cy="27" r="9" fill="none" stroke={P.ink} strokeWidth="2.6" />
        <circle cx="56" cy="27" r="9" fill="none" stroke={P.ink} strokeWidth="2.6" />
        <path
          d="M28 27l8-11h9l-6 11zM36 16l-4 11M45 16l11 11M40 16h8"
          stroke={P.sage}
          strokeWidth="2.2"
          fill="none"
        />
        <circle cx="28" cy="27" r="1.6" fill={P.brass} />
        <circle cx="56" cy="27" r="1.6" fill={P.brass} />
      </g>
      {/* Tool tray */}
      <rect x="47" y="36" width="22" height="7" rx="2.5" fill={P.wood} stroke={P.woodDark} strokeWidth="1.3" />
      <path d="M48 36c1-4 6-4 7 0" stroke={P.slateDark} strokeWidth="2" fill="none" />
      <rect x="51" y="34" width="4" height="5" rx="1" fill={P.brass} />
      <circle cx="62" cy="39.5" r="2.2" fill={P.slateDark} />
      <path d="M42 38h6" stroke={P.slate} strokeWidth="2.5" />
    </>
  ),
};

/* --------------------------------------------------------------------------
   Category fallbacks
   -------------------------------------------------------------------------- */

const CATEGORY_ARTWORKS: Record<string, Illustration> = {
  "hardware-tools": (
    <>
      <ellipse cx="40" cy="69" rx="28" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Toolbox */}
      <path d="M11 32h58c3 0 5 2 5 5v24c0 3-2 5-5 5H11c-3 0-5-2-5-5V37c0-3 2-5 5-5z" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.6" />
      <rect x="6" y="32" width="68" height="9" rx="3" fill={P.coral} opacity="0.55" />
      <path d="M26 32c0-9 28-9 28 0" stroke={P.slateDark} strokeWidth="4" fill="none" strokeLinecap="round" />
      <rect x="35" y="38" width="10" height="9" rx="2" fill={P.brass} />
      {/* Wrench */}
      <path
        d="M27 48l12 12m0-12L27 60"
        stroke={P.cream}
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="28" cy="49" r="4" fill="none" stroke={P.cream} strokeWidth="2.6" />
      <circle cx="52" cy="56" r="3.5" fill={P.brassLight} />
      <path d="M14 58h6" stroke={P.wood} strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  "music-instruments": (
    <>
      <ellipse cx="40" cy="70" rx="26" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Music note */}
      <path d="M31 20v28c0 6-5 10-11 9-5-1-7-5-5-9 2-4 7-6 11-5V18l26-6v8z" fill={P.brass} stroke={P.brassDark} strokeWidth="1.5" />
      <circle cx="22" cy="54" r="7" fill={P.terracotta} stroke={P.terracottaDark} strokeWidth="1.4" />
      <circle cx="48" cy="45" r="6" fill={P.forest} stroke={P.forestMid} strokeWidth="1.4" />
      <path d="M52 16v32" stroke={P.forest} strokeWidth="4" strokeLinecap="round" />
      <path d="M52 16l14 5" stroke={P.forestMid} strokeWidth="4" strokeLinecap="round" />
      <path d="M12 26c-2-3 1-4 0-7M68 34c-2-3 1-4 0-7" stroke={P.sage} strokeWidth="1.5" strokeLinecap="round" fill="none" />
    </>
  ),
  "kitchen-coffee": (
    <>
      <ellipse cx="40" cy="69" rx="27" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Cup + saucer */}
      <ellipse cx="38" cy="62" rx="25" ry="5" fill={P.creamDark} stroke={P.slateLight} strokeWidth="1.4" />
      <path d="M18 32h40v16c0 9-8 15-20 15s-20-6-20-15z" fill={P.cream} stroke={P.woodDark} strokeWidth="1.6" />
      <path d="M58 36c10 0 11 14 0 15" stroke={P.wood} strokeWidth="3.5" fill="none" />
      <ellipse cx="38" cy="33" rx="20" ry="4" fill={P.woodDark} />
      <ellipse cx="38" cy="33" rx="15" ry="2.4" fill={P.wood} />
      <path d="M28 22c-2-4 2-6 0-10M40 21c-2-4 2-6 0-10M52 22c-2-4 2-6 0-10" stroke={P.sage} strokeWidth="2" strokeLinecap="round" fill="none" />
    </>
  ),
  "audio-av-gear": (
    <>
      <ellipse cx="40" cy="69" rx="28" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Speaker */}
      <rect x="14" y="12" width="40" height="54" rx="5" fill={P.slate} stroke={P.slateDark} strokeWidth="1.6" />
      <circle cx="34" cy="30" r="9" fill={P.slateDark} />
      <circle cx="34" cy="30" r="5.5" fill={P.forest} />
      <circle cx="34" cy="30" r="2" fill={P.brass} />
      <circle cx="34" cy="52" r="12" fill={P.slateDark} />
      <circle cx="34" cy="52" r="8" fill={P.forestMid} />
      <circle cx="34" cy="52" r="3" fill={P.brassLight} />
      {/* Sound waves */}
      <path d="M60 24c4 6 4 16 0 22M67 18c7 10 7 26 0 36" stroke={P.brass} strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <circle cx="20" cy="17" r="1.6" fill={P.terracotta} />
    </>
  ),
  "outdoor-trails": (
    <>
      <ellipse cx="40" cy="70" rx="30" ry="4.5" fill={P.ink} opacity="0.18" />
      {/* Mountains */}
      <path d="M6 62L28 20l12 22 8-10 26 30z" fill={P.forest} stroke={P.forestMid} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M28 20l7 13-7 4-5-4z" fill={P.cream} />
      <path d="M48 32l6 7-6 3-4-4z" fill={P.cream} opacity="0.9" />
      <path d="M6 62l14-22 10 14 6-6 18 14z" fill={P.sage} opacity="0.55" />
      {/* Sun */}
      <circle cx="60" cy="18" r="7" fill={P.brassLight} stroke={P.brass} strokeWidth="1.6" />
      {/* Trail */}
      <path d="M10 65c10-4 20-2 30 1s18 2 30-2" stroke={P.creamDark} strokeWidth="2.5" strokeDasharray="4 3" fill="none" strokeLinecap="round" />
      {/* Pine */}
      <path d="M14 63l6-12 6 12z" fill={P.forestMid} />
    </>
  ),
};

const DEFAULT_ARTWORK: Illustration = (
  <>
    <ellipse cx="40" cy="69" rx="26" ry="4.5" fill={P.ink} opacity="0.18" />
    {/* Crate */}
    <rect x="12" y="28" width="56" height="36" rx="4" fill={P.wood} stroke={P.woodDark} strokeWidth="1.6" />
    <rect x="16" y="32" width="48" height="28" rx="2" fill={P.woodLight} />
    <path d="M16 32l48 28M64 32L16 60" stroke={P.woodDark} strokeWidth="2.4" opacity="0.55" />
    <rect x="12" y="28" width="56" height="8" rx="3" fill={P.brass} opacity="0.85" />
    <circle cx="20" cy="32" r="1.5" fill={P.brassDark} />
    <circle cx="60" cy="32" r="1.5" fill={P.brassDark} />
    <rect x="33" y="21" width="14" height="7" rx="2" fill={P.slate} />
  </>
);

/* --------------------------------------------------------------------------
   Keyword resolver
   -------------------------------------------------------------------------- */

const KEYWORD_MATCHERS: Array<{ key: string; patterns: RegExp[] }> = [
  { key: "wirelessMic", patterns: [/lapel|wireless[\s-]*mic|lavalier/] },
  { key: "soldering", patterns: [/solder|hakko/] },
  { key: "printer3d", patterns: [/printer|3d[\s-]*print|prusa/] },
  { key: "oscilloscope", patterns: [/oscillo/] },
  { key: "screwdrivers", patterns: [/screwdriver|bit[\s-]*driver/] },
  { key: "drill", patterns: [/drill/] },
  { key: "powerSupply", patterns: [/power[\s-]*supply|bench[\s-]*psu|\bpsu\b/] },
  { key: "audioInterface", patterns: [/audio[\s-]*interface|interface/] },
  { key: "studioMic", patterns: [/condenser|microphone|\bmic\b|studio[\s-]*mic/] },
  { key: "midiKeyboard", patterns: [/midi|keyboard|piano/] },
  { key: "guitar", patterns: [/guitar/] },
  { key: "cajon", patterns: [/caj|drum/] },
  { key: "espresso", patterns: [/espresso/] },
  { key: "grinder", patterns: [/grinder|burr/] },
  { key: "milkPitchers", patterns: [/milk|pitcher|frothing/] },
  { key: "induction", patterns: [/induction|cooktop|hot[\s-]*plate/] },
  { key: "knifeRoll", patterns: [/knife|utensil/] },
  { key: "projector", patterns: [/projector/] },
  { key: "tripodRingLight", patterns: [/tripod|ring[\s-]*light|light[\s-]*stand/] },
  { key: "paSpeaker", patterns: [/pa[\s-]*speaker|\bspeaker\b|\bpa\b/] },
  { key: "captureCard", patterns: [/capture|hdmi/] },
  { key: "trekkingPoles", patterns: [/trekking|poles?\b|hiking[\s-]*pole/] },
  { key: "headlamp", patterns: [/headlamp|flashlight|torch/] },
  { key: "firstAid", patterns: [/first[\s-]*aid|medical|trail[\s-]*kit/] },
  { key: "hammock", patterns: [/hammock|tent/] },
  { key: "bikeStand", patterns: [/bike[\s-]*repair|repair[\s-]*stand|\bbike\b|bicycle/] },
];

/** Resolves an item (plus optional category slug/icon) to an illustration key. */
export function resolveInventoryArtworkKey(
  item: Pick<InventoryItem, "id" | "name" | "icon">,
  categorySlug?: string | null,
  categoryIcon?: string | null,
): string | null {
  const haystack = [item.id, item.name, item.icon]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");

  for (const matcher of KEYWORD_MATCHERS) {
    if (matcher.patterns.some((pattern) => pattern.test(haystack))) {
      return matcher.key;
    }
  }

  const categoryKey = (categorySlug ?? categoryIcon ?? "").toLowerCase();
  if (/hardware|tool|workshop/.test(categoryKey)) return "cat:hardware-tools";
  if (/music|instrument|audio[\s-]*instrument/.test(categoryKey)) {
    return "cat:music-instruments";
  }
  if (/kitchen|coffee|food/.test(categoryKey)) return "cat:kitchen-coffee";
  if (/audio[\s-]*av|av[\s-]*gear|projection/.test(categoryKey)) {
    return "cat:audio-av-gear";
  }
  if (/outdoor|trail|mountain|courtyard/.test(categoryKey)) {
    return "cat:outdoor-trails";
  }
  return null;
}

export function InventoryItemArtwork({
  item,
  categorySlug,
  categoryIcon,
  className,
}: {
  item: Pick<InventoryItem, "id" | "name" | "icon">;
  categorySlug?: string | null;
  categoryIcon?: string | null;
  className?: string;
}) {
  const key = resolveInventoryArtworkKey(item, categorySlug, categoryIcon);

  let artwork: Illustration = DEFAULT_ARTWORK;
  if (key?.startsWith("cat:")) {
    artwork = CATEGORY_ARTWORKS[key.slice(4)] ?? DEFAULT_ARTWORK;
  } else if (key) {
    artwork = ARTWORKS[key] ?? DEFAULT_ARTWORK;
  }

  return (
    <svg
      viewBox="0 0 80 80"
      aria-hidden="true"
      focusable="false"
      className={cn("block select-none", className)}
    >
      {artwork}
    </svg>
  );
}

export default InventoryItemArtwork;
