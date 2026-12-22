export const MAX_TTS_CHARS = 2000;

const DEFAULT_VOICE_ENGINE_URL = "http://127.0.0.1:8001";

/** Returns the configured voice-engine base URL with trailing slashes stripped. */
export function getVoiceEngineUrl(): string {
  const configured = process.env.VOICE_ENGINE_URL?.trim();
  return (configured || DEFAULT_VOICE_ENGINE_URL).replace(/\/+$/, "");
}

/**
 * Converts grounded markdown answers into clean plain text suitable for
 * speech synthesis: strips code blocks, inline code backticks, markdown links,
 * images, heading markers, emphasis markers, blockquotes, and list bullets,
 * collapses whitespace, and caps the result at MAX_TTS_CHARS.
 */
export function stripMarkdownForSpeech(input: string): string {
  if (typeof input !== "string") return "";
  let text = input.replace(/\r\n?/g, "\n");

  // Fenced code blocks are not useful spoken content.
  text = text.replace(/```[\s\S]*?```/g, " ");
  // Inline code: keep the code text, drop the backticks.
  text = text.replace(/`+([^`\n]*)`+/g, "$1");

  // Images before links so `![alt](url)` is not treated as a link.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  // Markdown links: [label](url) -> label.
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  // Line-level constructs: headings, blockquotes, list bullets, horizontal rules.
  text = text
    .split("\n")
    .map((line) => {
      let next = line;
      next = next.replace(/^\s{0,3}#{1,6}\s+/, "");
      next = next.replace(/^\s{0,3}(?:>\s?)+/, "");
      next = next.replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/, "");
      return next;
    })
    .filter((line) => !/^\s*(?:[-*_]\s*){3,}$/.test(line))
    .join(" ");

  // Emphasis markers.
  text = text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?:;]|$)/g, "$1$2");

  // Any leftover stray markdown punctuation.
  text = text.replace(/[*_`#]+/g, "");

  text = text.replace(/\s+/g, " ").trim();
  if (text.length > MAX_TTS_CHARS) {
    text = text.slice(0, MAX_TTS_CHARS).trimEnd();
  }
  return text;
}

/** First chunk stays short so the first audio frame can start playing quickly. */
export const FIRST_TTS_CHUNK_MAX_CHARS = 140;
/** Subsequent chunks may be longer while still staying snappy. */
export const NEXT_TTS_CHUNK_MAX_CHARS = 240;

const SENTENCE_END_PATTERN = /[.!?]/;
const CLAUSE_BOUNDARY_PATTERN = /[,;:—–]/;

/**
 * Finds a clean cut point at or before `maxChars`: prefers the last sentence
 * boundary, then a clause boundary, then a word boundary, and only hard-cuts
 * when no natural boundary exists.
 */
function findChunkBoundary(text: string, maxChars: number): number {
  const window = text.slice(0, maxChars);
  const minClauseCut = Math.max(1, Math.floor(maxChars * 0.35));

  // 1. Sentence boundary (punctuation followed by whitespace or end of text).
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (!SENTENCE_END_PATTERN.test(window[index] ?? "")) continue;
    let end = index + 1;
    while (end < window.length && SENTENCE_END_PATTERN.test(window[end] ?? "")) {
      end += 1;
    }
    const nextChar = text[end];
    if (nextChar === undefined || /\s/.test(nextChar)) {
      return end;
    }
  }

  // 2. Clause boundary (comma, semicolon, colon, dash).
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (CLAUSE_BOUNDARY_PATTERN.test(window[index] ?? "")) {
      const end = index + 1;
      if (end >= minClauseCut) return end;
    }
  }

  // 3. Word boundary.
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (/\s/.test(window[index] ?? "")) {
      if (index >= Math.floor(maxChars * 0.2)) return index;
      break;
    }
  }

  // 4. Hard cut.
  return maxChars;
}

/**
 * Cleans markdown for speech and splits longer replies into sentence chunks for
 * pipelined TTS playback. The first chunk is kept at or below 140 characters
 * (when possible at a sentence/clause boundary) so audio starts quickly; later
 * chunks stay at or below 240 characters.
 */
export function splitTextForStreamingTts(input: string): string[] {
  const cleaned = stripMarkdownForSpeech(input);
  if (!cleaned) return [];

  const chunks: string[] = [];
  let remaining = cleaned;
  while (remaining.length > 0) {
    const maxChars =
      chunks.length === 0 ? FIRST_TTS_CHUNK_MAX_CHARS : NEXT_TTS_CHUNK_MAX_CHARS;
    if (remaining.length <= maxChars) {
      const chunk = remaining.trim();
      if (chunk) chunks.push(chunk);
      break;
    }
    const cut = findChunkBoundary(remaining, maxChars);
    const chunk = remaining.slice(0, cut).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(cut).trim();
  }
  return chunks;
}
