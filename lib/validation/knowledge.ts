import { z } from "zod";

export const knowledgeSourceTypes = [
  "manual",
  "faq",
  "troubleshooting",
  "product_description",
  "review_digest",
  "return_policy",
] as const;

export const knowledgeSourceTypeSchema = z.enum(knowledgeSourceTypes);

export const chunkingOptionsSchema = z.object({
  chunkSizeChars: z.coerce.number().int().min(200).max(4000).default(900),
  chunkOverlapChars: z.coerce.number().int().min(0).max(500).default(140),
});

export const createKnowledgeDocumentSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  sourceType: knowledgeSourceTypeSchema,
  title: z.string().trim().min(4, "Document title must be at least 4 characters.").max(180),
  content: z
    .string()
    .trim()
    .min(20, "Document body content must be at least 20 characters.")
    .max(40_000),
  isPublished: z.boolean().default(true),
  chunkSizeChars: chunkingOptionsSchema.shape.chunkSizeChars.optional(),
  chunkOverlapChars: chunkingOptionsSchema.shape.chunkOverlapChars.optional(),
});

export const updateKnowledgeDocumentSchema = z.object({
  documentId: z.string().uuid(),
  productId: z.string().uuid().nullable().optional(),
  sourceType: knowledgeSourceTypeSchema,
  title: z.string().trim().min(4, "Document title must be at least 4 characters.").max(180),
  content: z
    .string()
    .trim()
    .min(20, "Document body content must be at least 20 characters.")
    .max(40_000),
  isPublished: z.boolean().optional(),
  chunkSizeChars: chunkingOptionsSchema.shape.chunkSizeChars.optional(),
  chunkOverlapChars: chunkingOptionsSchema.shape.chunkOverlapChars.optional(),
});
