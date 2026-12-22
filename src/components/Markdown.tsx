"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Check, Hash } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { useToast } from "./Toast";

interface MarkdownProps {
  source: string;
  className?: string;
}

export interface TocHeading {
  id: string;
  text: string;
  level: number;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

function HeadingAnchor({ id }: { id: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const url = `${window.location.origin}${window.location.pathname}#${id}`;
    const copiedOk = await copyToClipboard(url);
    if (!copiedOk) {
      toast("Could not copy link", {
        description: "Clipboard access was blocked.",
        variant: "error",
      });
      return;
    }
    setCopied(true);
    toast("Link copied", { description: `#${id}` });
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label="Copy link to section"
      title="Copy link to section"
      className="heading-anchor ml-1.5 inline-flex size-5 shrink-0 translate-y-px items-center justify-center rounded align-middle text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-150 hover:bg-secondary hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none group-hover/heading:opacity-100"
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="check"
            initial={{ opacity: 0, scale: 0.7, rotate: -12 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            className="inline-flex text-emerald-500 dark:text-emerald-400"
          >
            <Check className="size-3.5" />
          </motion.span>
        ) : (
          <motion.span
            key="hash"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            className="inline-flex"
          >
            <Hash className="size-3.5" />
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  return /^(https?:\/\/|mailto:)/i.test(trimmed);
}

/** Removes inline markdown markers so heading ids and TOC labels stay plain. */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .trim();
}

function headingSlug(text: string): string {
  const base = stripInlineMarkdown(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "section";
}

function uniqueHeadingId(text: string, used: Map<string, number>): string {
  const base = headingSlug(text);
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

const INLINE_SPLIT =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|!\[[^\]\n]*\]\([^)\s]+\)|\[[^\]\n]+\]\([^)\s]+\))/g;

/** Renders inline markdown (bold, inline code, images, links) as React nodes. */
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

    const imageMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(part);
    if (imageMatch) {
      const alt = imageMatch[1];
      const src = imageMatch[2];
      if (!isSafeHref(src)) {
        return <span key={key}>{alt}</span>;
      }
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={key} src={src} alt={alt} loading="lazy" />
      );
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

/** Returns the h2/h3 headings of a markdown document with deterministic ids. */
export function extractHeadings(markdown: string): TocHeading[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const used = new Map<string, number>();
  const headings: TocHeading[] = [];
  let inFence = false;

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = HEADING_RE.exec(line);
    if (!match) continue;
    const level = match[1].length;
    if (level !== 2 && level !== 3) continue;
    const text = stripInlineMarkdown(match[2]);
    if (!text) continue;
    headings.push({
      id: uniqueHeadingId(text, used),
      text,
      level,
    });
  }

  return headings;
}

/** Safe, dependency-free markdown renderer for wiki page bodies. */
export function Markdown({ source, className }: MarkdownProps) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  const used = new Map<string, number>();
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
      const rawText = heading[2];
      const content = renderInline(rawText, `h-${key}`);
      const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4";
      if (level === 2 || level === 3) {
        const id = uniqueHeadingId(rawText, used);
        blocks.push(
          <Tag key={`b-${key++}`} id={id} className="group/heading">
            {content}
            <HeadingAnchor id={id} />
          </Tag>,
        );
      } else {
        blocks.push(<Tag key={`b-${key++}`}>{content}</Tag>);
      }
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

  return <div className={cn("wiki-prose", className)}>{blocks}</div>;
}
