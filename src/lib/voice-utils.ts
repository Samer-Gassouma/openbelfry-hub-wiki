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
