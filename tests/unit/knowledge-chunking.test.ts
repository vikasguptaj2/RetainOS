import { describe, expect, it } from "vitest";
import {
  chunkKnowledgeDocument,
  computeDocumentContentHash,
  computeKnowledgeChunkHash,
  estimateTokenCount,
  normalizeKnowledgeText,
} from "@/features/knowledge-base/chunking";

describe("Knowledge Base Normalization, Hashing & Markdown Chunking", () => {
  it("normalizes CRLF line endings, NFC accents, zero-width spaces, and trailing indentation", () => {
    const raw =
      "Reset\u200B Guide\r\n\r\n\r\n\r\nStep 1: Cafe\u0301   button\u0007   \r\nHold for 10s.";
    const clean = normalizeKnowledgeText(raw);

    expect(clean).not.toContain("\r");
    expect(clean).not.toContain("\u200B");
    expect(clean).not.toContain("\u0007");
    expect(clean).toContain("Step 1: Caf\u00e9 button");
    expect(clean).not.toMatch(/\n{3,}/);
  });

  it("computes stable document and chunk hashes resilient to whitespace formatting drift", () => {
    const hashA = computeDocumentContentHash({
      merchantId: "00000000-0000-0000-0000-000000000001",
      productId: null,
      sourceType: "manual",
      title: "PulseBuds  Pro  Manual",
      content: "Line one\r\n\r\nLine two   ",
    });

    const hashB = computeDocumentContentHash({
      merchantId: "00000000-0000-0000-0000-000000000001",
      productId: null,
      sourceType: "manual",
      title: "PulseBuds Pro Manual",
      content: "Line one\n\nLine two",
    });

    expect(hashA).toBe(hashB);

    const chunkA = computeKnowledgeChunkHash("Setup", "Check optical pins.");
    const chunkEdited = computeKnowledgeChunkHash(
      "Setup",
      "Check optical pins for protective film."
    );
    expect(chunkA).not.toBe(chunkEdited);
  });

  it("splits Markdown headings and Step labels while honoring custom chunkSize and overlap", () => {
    const content = [
      "# Charging Contacts",
      "Clean gold pogo pins gently using a dry microfiber cloth before seating both earbuds cleanly.",
      "",
      "Step 1: Hardware Factory Reset",
      "Press and hold the multifunction case button for twelve full seconds until the LED flashes amber three times.",
      "",
      "Step 2: Fresh Pairing",
      "Remove old Bluetooth entries on your phone and pair again cleanly from the Bluetooth settings list.",
    ].join("\n");

    const chunks = chunkKnowledgeDocument({
      title: "PulseBuds Care Manual",
      content,
      options: { chunkSizeChars: 220, chunkOverlapChars: 40 },
    });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.map((c) => c.heading)).toEqual([
      "Charging Contacts",
      "Step 1: Hardware Factory Reset",
      "Step 2: Fresh Pairing",
    ]);
    expect(chunks.every((c, idx) => c.chunkIndex === idx)).toBe(true);
    expect(chunks.every((c) => c.contentHash.length === 24)).toBe(true);
    expect(chunks.every((c) => c.tokenCount === estimateTokenCount(c.content))).toBe(true);
  });

  it("sub-splits oversized single paragraphs with bounded overlap", () => {
    const longSentence =
      "Verify the braided USB-C PD 3.1 cable rated at 100W E-Marker negotiates 20V 5A profile cleanly. ".repeat(
        8
      );
    const chunks = chunkKnowledgeDocument({
      title: "Cable Diagnostic",
      content: `# USB-C Negotiation\n${longSentence}`,
      options: { chunkSizeChars: 240, chunkOverlapChars: 60 },
    });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((c) => c.content.length <= 260)).toBe(true);
    expect(chunks.every((c) => c.heading === "USB-C Negotiation")).toBe(true);
  });
});
