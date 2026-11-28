import crypto from "node:crypto";

export interface KnowledgeChunkDraft {
  chunkIndex: number;
  heading: string | null;
  content: string;
  tokenCount: number;
  contentHash: string;
}

export interface KnowledgeChunkingOptions {
  chunkSizeChars?: number;
  chunkOverlapChars?: number;
}

/**
 * Normalizes document text consistently before hashing, chunking, or search
 * triggers run: applies NFC Unicode normalization, unifies line endings, strips
 * control characters, and collapses redundant whitespace.
 */
export function normalizeKnowledgeText(raw: string): string {
  const normalized = raw
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\u200B|\u200C|\u200D|\uFEFF/g, "");

  return normalized
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function computeKnowledgeChunkHash(
  heading: string | null,
  content: string
): string {
  const normHeading = heading ? normalizeKnowledgeText(heading) : "";
  const normContent = normalizeKnowledgeText(content);
  return crypto
    .createHash("sha256")
    .update(`${normHeading}::${normContent}`)
    .digest("hex")
    .slice(0, 24);
}

export function computeDocumentContentHash(params: {
  merchantId: string;
  productId: string | null;
  sourceType: string;
  title: string;
  content: string;
}): string {
  const canonical = JSON.stringify({
    merchantId: params.merchantId,
    productId: params.productId,
    sourceType: params.sourceType,
    title: normalizeKnowledgeText(params.title),
    content: normalizeKnowledgeText(params.content),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 32);
}

export function estimateTokenCount(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words * 1.3));
}

function splitParagraphWithOverlap(
  paragraph: string,
  maxChars: number,
  overlapChars: number
): string[] {
  if (paragraph.length <= maxChars) {
    return [paragraph];
  }

  const slices: string[] = [];
  let cursor = 0;

  while (cursor < paragraph.length) {
    let end = Math.min(paragraph.length, cursor + maxChars);
    if (end < paragraph.length) {
      const sentenceBoundary = paragraph.lastIndexOf(". ", end);
      const wordBoundary = paragraph.lastIndexOf(" ", end);
      if (sentenceBoundary > cursor + Math.floor(maxChars * 0.45)) {
        end = sentenceBoundary + 1;
      } else if (wordBoundary > cursor + Math.floor(maxChars * 0.45)) {
        end = wordBoundary;
      }
    }

    const slice = paragraph.slice(cursor, end).trim();
    if (slice) {
      slices.push(slice);
    }
    if (end >= paragraph.length) break;

    const nextCursor = Math.max(cursor + 1, end - overlapChars);
    cursor = nextCursor;
  }

  return slices;
}

function extractOverlapTail(text: string, overlapChars: number): string {
  if (overlapChars <= 0 || text.length === 0) return "";
  if (text.length <= overlapChars) return text;
  const rough = text.slice(text.length - overlapChars);
  const firstSpace = rough.indexOf(" ");
  return firstSpace > 0 && firstSpace < rough.length - 12
    ? rough.slice(firstSpace + 1).trim()
    : rough.trim();
}

/**
 * Heading-aware chunker preserving semantic section boundaries (`#` markdown
 * headings and `Step N:` headings) with configurable target size and overlap.
 */
export function chunkKnowledgeDocument(params: {
  title: string;
  content: string;
  options?: KnowledgeChunkingOptions;
}): KnowledgeChunkDraft[] {
  const chunkSizeChars = Math.min(
    Math.max(params.options?.chunkSizeChars ?? 900, 200),
    4000
  );
  const requestedOverlap = params.options?.chunkOverlapChars ?? 140;
  const chunkOverlapChars = Math.min(
    Math.max(requestedOverlap, 0),
    Math.floor(chunkSizeChars * 0.45)
  );

  const normTitle = normalizeKnowledgeText(params.title);
  const normContent = normalizeKnowledgeText(params.content);
  if (!normContent) return [];

  // Parse content into heading-scoped sections
  const lines = normContent.split("\n");
  const sections: Array<{ heading: string | null; paragraphs: string[] }> = [];
  let currentHeading: string | null = null;
  let currentLines: string[] = [];

  const flushSection = () => {
    const joined = currentLines.join("\n").trim();
    if (!joined) {
      currentLines = [];
      return;
    }
    const paragraphs = joined
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length > 0) {
      sections.push({
        heading: currentHeading,
        paragraphs,
      });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const markdownHeadingMatch = line.match(/^#{1,4}\s+(.+)$/);
    const stepHeadingMatch = line.match(/^(Step\s+\d+\s*[:—-]\s*.+)$/i);

    if (markdownHeadingMatch) {
      flushSection();
      currentHeading = markdownHeadingMatch[1].trim();
      continue;
    }

    if (stepHeadingMatch && line.length <= 120) {
      flushSection();
      currentHeading = stepHeadingMatch[1].trim();
      continue;
    }

    currentLines.push(line);
  }
  flushSection();

  if (sections.length === 0) {
    sections.push({
      heading: normTitle,
      paragraphs: [normContent],
    });
  }

  const drafts: KnowledgeChunkDraft[] = [];

  for (const section of sections) {
    const headingLabel =
      section.heading ?? `${normTitle} — Section ${drafts.length + 1}`;
    const expandedParagraphs = section.paragraphs.flatMap((p) =>
      splitParagraphWithOverlap(p, chunkSizeChars, chunkOverlapChars)
    );

    let buffer = "";
    for (const para of expandedParagraphs) {
      if (!buffer) {
        buffer = para;
        continue;
      }

      if (buffer.length + 2 + para.length <= chunkSizeChars) {
        buffer = `${buffer}\n\n${para}`;
      } else {
        const finalized = buffer.trim();
        drafts.push({
          chunkIndex: drafts.length,
          heading: headingLabel,
          content: finalized,
          tokenCount: estimateTokenCount(finalized),
          contentHash: computeKnowledgeChunkHash(headingLabel, finalized),
        });

        const overlapPrefix = extractOverlapTail(finalized, chunkOverlapChars);
        buffer =
          overlapPrefix &&
          overlapPrefix.length + 1 + para.length <= chunkSizeChars
            ? `${overlapPrefix}\n${para}`
            : para;
      }
    }

    if (buffer.trim()) {
      const finalized = buffer.trim();
      drafts.push({
        chunkIndex: drafts.length,
        heading: headingLabel,
        content: finalized,
        tokenCount: estimateTokenCount(finalized),
        contentHash: computeKnowledgeChunkHash(headingLabel, finalized),
      });
    }
  }

  return drafts;
}
