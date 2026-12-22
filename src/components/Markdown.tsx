import type { ReactNode } from "react";

interface MarkdownProps {
  source: string;
  className?: string;
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  return /^(https?:\/\/|mailto:)/i.test(trimmed);
}

const INLINE_SPLIT =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))/g;

/** Renders inline markdown (bold, inline code, links) as React nodes. */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(INLINE_SPLIT);
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (!part) return null;

    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={key}>{renderInline(part.slice(2, -2), `${key}-b`)}</strong>;
    }

    const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (linkMatch) {
      const label = linkMatch[1];
      const href = linkMatch[2];
      if (!isSafeHref(href)) {
        return <span key={key}>{label}</span>;
      }
      const external = /^https?:\/\//i.test(href);
      return (
        <a
          key={key}
          href={href}
          {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
        >
          {renderInline(label, `${key}-l`)}
        </a>
      );
    }

    return <span key={key}>{part}</span>;
  });
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const UNORDERED_RE = /^\s*[-*+]\s+(.*)$/;
const ORDERED_RE = /^\s*(\d+)[.)]\s+(.*)$/;
const HR_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const FENCE_RE = /^\s*```/;

function isBlockStart(line: string): boolean {
  return (
    HEADING_RE.test(line) ||
    UNORDERED_RE.test(line) ||
    ORDERED_RE.test(line) ||
    HR_RE.test(line) ||
    QUOTE_RE.test(line) ||
    FENCE_RE.test(line)
  );
}

/** Safe, dependency-free markdown renderer for wiki page bodies. */
export function Markdown({ source, className }: MarkdownProps) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code blocks
    if (FENCE_RE.test(line)) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={`b-${key++}`}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Headings
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      const content = renderInline(heading[2], `h-${key}`);
      const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4";
      blocks.push(<Tag key={`b-${key++}`}>{content}</Tag>);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push(<hr key={`b-${key++}`} />);
      i += 1;
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const match = QUOTE_RE.exec(lines[i]);
        if (!match) break;
        quoteLines.push(match[1]);
        i += 1;
      }
      blocks.push(
        <blockquote key={`b-${key++}`}>
          {renderInline(quoteLines.join(" "), `q-${key}`)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (UNORDERED_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = UNORDERED_RE.exec(lines[i]);
        if (!match) break;
        items.push(match[1]);
        i += 1;
      }
      blocks.push(
        <ul key={`b-${key++}`}>
          {items.map((item, index) => (
            <li key={index}>{renderInline(item, `ul-${key}-${index}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (ORDERED_RE.test(line)) {
      const items: string[] = [];
      let start = 1;
      const first = ORDERED_RE.exec(line);
      if (first) start = Number(first[1]) || 1;
      while (i < lines.length) {
        const match = ORDERED_RE.exec(lines[i]);
        if (!match) break;
        items.push(match[2]);
        i += 1;
      }
      blocks.push(
        <ol key={`b-${key++}`} start={start}>
          {items.map((item, index) => (
            <li key={index}>{renderInline(item, `ol-${key}-${index}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    const paragraphLines: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraphLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`b-${key++}`}>{renderInline(paragraphLines.join(" "), `p-${key}`)}</p>,
    );
  }

  return <div className={className ? `prose ${className}` : "prose"}>{blocks}</div>;
}
