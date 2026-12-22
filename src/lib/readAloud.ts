export interface ReadAloudChunk {
  index: number;
  heading: string | null;
  text: string;
}

const SENTENCE_END_PATTERN = /[.!?]/;
const CLAUSE_BOUNDARY_PATTERN = /[,;:—–]/;

/** Strips inline markdown so a line or paragraph reads cleanly aloud. */
function cleanInline(input: string): string {
  if (typeof input !== "string") return "";
  let text = input;

  // Images are not spoken; drop them entirely before handling links.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  text = text.replace(/<img\b[^>]*>/gi, " ");

  // Markdown links keep their readable label.
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");

  // Inline code keeps its contents without backticks.
  text = text.replace(/`+([^`\n]*)`+/g, "$1");

  // Emphasis and strikethrough markers.
  text = text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?:;]|$)/g, "$1$2");

  // HTML tags and stray markdown punctuation.
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/[*_`#]+/g, "");

  // A few common HTML entities.
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'");

  return text.replace(/\s+/g, " ").trim();
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  if (!trimmed.includes("|") && !/^:?-{3,}:?$/.test(trimmed)) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const pipeCount = (trimmed.match(/\|/g) ?? []).length;
  return trimmed.startsWith("|") || trimmed.endsWith("|") || pipeCount >= 2;
}

/**
 * Finds a clean cut point at or before `maxChars`: prefers the last sentence
 * boundary, then a clause boundary, then a word boundary, and only hard-cuts
 * when no natural boundary exists.
 */
function findParagraphBreak(text: string, maxChars: number): number {
  const window = text.slice(0, maxChars);

  // 1. Sentence boundary (punctuation, optional closing quotes, then whitespace).
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (!SENTENCE_END_PATTERN.test(window[index] ?? "")) continue;
    let end = index + 1;
    while (end < window.length && /[.!?"')\]]/.test(window[end] ?? "")) {
      end += 1;
    }
    const nextChar = text[end];
    if (
      end <= maxChars &&
      end > 0 &&
      (nextChar === undefined || /\s/.test(nextChar))
    ) {
      return end;
    }
  }

  // 2. Clause boundary (comma, semicolon, colon, dash).
  const minClauseCut = Math.max(1, Math.floor(maxChars * 0.35));
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (CLAUSE_BOUNDARY_PATTERN.test(window[index] ?? "")) {
      const end = index + 1;
      if (end >= minClauseCut) return end;
    }
  }

  // 3. Word boundary.
  const minWordCut = Math.max(1, Math.floor(maxChars * 0.2));
  for (let index = window.length - 1; index >= 0; index -= 1) {
    if (/\s/.test(window[index] ?? "")) {
      if (index >= minWordCut) return index;
      break;
    }
  }

  // 4. Hard cut.
  return maxChars;
}

function splitParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const pieces: string[] = [];
  let remaining = paragraph;
  while (remaining.length > maxChars) {
    const cut = Math.max(1, findParagraphBreak(remaining, maxChars));
    const piece = remaining.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) pieces.push(remaining);
  return pieces;
}

/**
 * Turns an article title and markdown body into clean, speakable chunks for
 * read-aloud playback. Starts with the article title, strips markdown syntax
 * (code blocks are skipped, images dropped, links reduced to labels), tracks
 * the active section heading, and splits long paragraphs on sentence
 * boundaries so every chunk stays at or below `maxChars`.
 */
export function buildReadAloudChunks(
  title: string,
  bodyMarkdown: string,
  maxChars = 320,
): ReadAloudChunk[] {
  const limit =
    Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 320;
  const chunks: ReadAloudChunk[] = [];

  const push = (heading: string | null, text: string) => {
    const cleaned = text.replace(/\s+/g, " ").trim();
    if (!cleaned) return;
    chunks.push({ index: chunks.length, heading, text: cleaned });
  };

  const cleanTitle = cleanInline(title);
  if (cleanTitle) push(null, cleanTitle);

  const source =
    typeof bodyMarkdown === "string"
      ? bodyMarkdown.replace(/\r\n?/g, "\n")
      : "";

  let currentHeading: string | null = null;
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const paragraph = cleanInline(paragraphLines.join(" "));
    paragraphLines = [];
    if (!paragraph) return;
    for (const piece of splitParagraph(paragraph, limit)) {
      push(currentHeading, piece);
    }
  };

  let inFence = false;
  let fenceChar = "";
  for (const rawLine of source.split("\n")) {
    const line = rawLine.replace(/\s+$/, "");
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      const char = marker[0] ?? "";
      if (!inFence) {
        flushParagraph();
        inFence = true;
        fenceChar = char;
      } else if (char === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (headingMatch) {
      flushParagraph();
      const headingText = cleanInline(headingMatch[1] ?? "");
      if (headingText) {
        currentHeading = headingText;
        push(currentHeading, headingText);
      }
      continue;
    }

    if (/^\s*(?:[-*_]\s*){3,}\s*$/.test(line)) {
      flushParagraph();
      continue;
    }

    if (isTableSeparator(line)) continue;

    if (isTableRow(line)) {
      const cells = line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cleanInline(cell))
        .filter(Boolean);
      if (cells.length > 0) {
        paragraphLines.push(`${cells.join(", ")}.`);
      }
      continue;
    }

    let cleanedLine = line;
    cleanedLine = cleanedLine.replace(/^\s{0,3}(?:>\s?)+/, "");
    cleanedLine = cleanedLine.replace(
      /^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/,
      "",
    );
    cleanedLine = cleanedLine.replace(/^\s*\d+[.)]\s+/, "");
    paragraphLines.push(cleanedLine);
  }
  flushParagraph();

  return chunks;
}
