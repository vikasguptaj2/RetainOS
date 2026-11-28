"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BookPlus, DatabaseZap, Eye, EyeOff, Pencil, Trash2 } from "lucide-react";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import {
  createKnowledgeDocAction,
  deleteKnowledgeDocAction,
  reindexKnowledgeEmbeddingsAction,
  toggleKnowledgeDocPublishedAction,
  updateKnowledgeDocAction,
} from "@/features/merchants/actions";
import type { MerchantKnowledgeIndexStats } from "@/ai/retrieval/indexing";

export interface KnowledgeDocRow {
  id: string;
  productId: string | null;
  productName: string | null;
  sourceType: string;
  title: string;
  slug: string;
  content: string;
  version?: number;
  isPublished: boolean;
  chunkCount?: number;
  compatibleEmbeddedCount?: number;
  staleEmbeddedCount?: number;
  indexingStatus?: string;
  lastIndexError?: string | null;
  updatedAt: Date;
}

type SourceTypeValue =
  | "troubleshooting"
  | "manual"
  | "faq"
  | "product_description"
  | "review_digest"
  | "return_policy";

export function KnowledgeEditorClient({
  documents,
  products,
  indexStats,
}: {
  documents: KnowledgeDocRow[];
  products: Array<{ id: string; name: string }>;
  indexStats?: MerchantKnowledgeIndexStats;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [isIndexing, startIndexTransition] = React.useTransition();
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const [editingDocId, setEditingDocId] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState("");
  const [productId, setProductId] = React.useState<string>("");
  const [sourceType, setSourceType] = React.useState<SourceTypeValue>("troubleshooting");
  const [content, setContent] = React.useState("");
  const [chunkSizeChars, setChunkSizeChars] = React.useState("900");
  const [chunkOverlapChars, setChunkOverlapChars] = React.useState("140");

  function resetForm() {
    setEditingDocId(null);
    setTitle("");
    setProductId("");
    setSourceType("troubleshooting");
    setContent("");
  }

  function startEditing(doc: KnowledgeDocRow) {
    setBanner(null);
    setEditingDocId(doc.id);
    setTitle(doc.title);
    setProductId(doc.productId ?? "");
    setSourceType(doc.sourceType as SourceTypeValue);
    setContent(doc.content);
  }

  function handleReindex(forceReindex = false) {
    setBanner(null);
    startIndexTransition(async () => {
      const res = await reindexKnowledgeEmbeddingsAction(forceReindex);
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
        return;
      }
      const r = res.result;
      if (!r) return;
      if (r.status === "skipped_no_credentials") {
        setBanner({
          tone: "error",
          text:
            r.fallbackReasons[0] ??
            "Embedding API credentials are not configured; PostgreSQL full-text keyword search remains active.",
        });
      } else if (r.status === "failed_fallback") {
        setBanner({
          tone: "error",
          text: `Embedding indexing fell back to keyword FTS: ${r.fallbackReasons[0] ?? "Provider unavailable."}`,
        });
      } else {
        setBanner({
          tone: "success",
          text: `Hybrid RAG vector index synced (${r.indexedCount} chunk(s) embedded, ${r.skippedCount} unchanged${r.embeddingModel ? `, model ${r.embeddingModel}` : ""}).`,
        });
        router.refresh();
      }
    });
  }

  function handleTogglePublish(doc: KnowledgeDocRow) {
    setBanner(null);
    startTransition(async () => {
      const res = await toggleKnowledgeDocPublishedAction({
        documentId: doc.id,
        isPublished: !doc.isPublished,
      });
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `"${doc.title}" marked ${!doc.isPublished ? "published" : "unpublished"}.`,
        });
        router.refresh();
      }
    });
  }

  function handleDelete(doc: KnowledgeDocRow) {
    setBanner(null);
    startTransition(async () => {
      const res = await deleteKnowledgeDocAction(doc.id);
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        if (editingDocId === doc.id) resetForm();
        setBanner({
          tone: "success",
          text: `Deleted knowledge document "${doc.title}" and its chunks.`,
        });
        router.refresh();
      }
    });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const parsedChunkSize = Number(chunkSizeChars) || 900;
    const parsedOverlap = Number(chunkOverlapChars) || 140;

    startTransition(async () => {
      if (editingDocId) {
        const res = await updateKnowledgeDocAction({
          documentId: editingDocId,
          productId: productId || null,
          sourceType,
          title,
          content,
          chunkSizeChars: parsedChunkSize,
          chunkOverlapChars: parsedOverlap,
        });

        if (res.error) {
          setBanner({ tone: "error", text: res.error });
        } else {
          const vecNote =
            res.indexResult?.status === "indexed"
              ? ` and re-embedded ${res.indexResult.indexedCount} chunk(s)`
              : " (stale vectors invalidated; FTS index updated)";
          setBanner({
            tone: "success",
            text: `Updated "${title}" (v${res.version ?? 2})${vecNote}.`,
          });
          resetForm();
          router.refresh();
        }
        return;
      }

      const res = await createKnowledgeDocAction({
        productId: productId || null,
        sourceType,
        title,
        content,
        chunkSizeChars: parsedChunkSize,
        chunkOverlapChars: parsedOverlap,
      });

      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        const vecNote =
          res.indexResult?.status === "indexed"
            ? ` and generated ${res.indexResult.indexedCount} pgvector embedding(s)`
            : " (pgvector unindexed without active credentials; keyword FTS index active)";
        setBanner({
          tone: "success",
          text: `Published "${title}"${vecNote}.`,
        });
        resetForm();
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Product Knowledge Base (Hybrid RAG Index)
          </h1>
          <p className="text-xs text-muted-foreground">
            Documents published here are normalized, heading-chunked, and indexed into PostgreSQL weighted tsvector FTS and 1536d pgvector cosine search.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {indexStats ? (
            <Badge
              tone={
                !indexStats.activeConfiguredSpaceId
                  ? "neutral"
                  : indexStats.totalChunks > 0 &&
                      indexStats.compatibleChunks === indexStats.totalChunks
                    ? "success"
                    : indexStats.staleModelChunks > 0
                      ? "warning"
                      : "neutral"
              }
            >
              {!indexStats.activeConfiguredSpaceId
                ? `Keyword FTS Only · ${indexStats.totalChunks} chunks (Unindexed — No Embedding Key)`
                : `Vectors: ${indexStats.compatibleChunks}/${indexStats.totalChunks} compatible${
                    indexStats.staleModelChunks > 0
                      ? ` (${indexStats.staleModelChunks} stale model)`
                      : ` (${indexStats.activeConfiguredModel})`
                  }`}
            </Badge>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isIndexing || isPending}
            onClick={() => handleReindex(false)}
          >
            <DatabaseZap className="h-3.5 w-3.5 text-accent" />
            {isIndexing ? "Indexing Vectors..." : "Sync Embeddings"}
          </Button>
        </div>
      </div>

      {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1 h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookPlus className="h-4 w-4 text-accent" />
              {editingDocId ? "Edit Knowledge Document" : "Publish Knowledge Doc"}
            </CardTitle>
            <CardDescription>
              Use Markdown `#` or `Step N:` headings; editing automatically invalidates stale vectors and increments version.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="docTitle">Document Title</Label>
                <Input
                  id="docTitle"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="PulseBuds Pro Multipoint Reset Steps"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="docProduct">Associated Product (Optional)</Label>
                <Select
                  id="docProduct"
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                >
                  <option value="">All products (General store guide)</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="docType">Source Type</Label>
                <Select
                  id="docType"
                  value={sourceType}
                  onChange={(e) =>
                    setSourceType(e.target.value as SourceTypeValue)
                  }
                >
                  <option value="troubleshooting">Troubleshooting Guide</option>
                  <option value="manual">Product Manual</option>
                  <option value="faq">Customer FAQ</option>
                  <option value="product_description">Product Specification</option>
                  <option value="review_digest">Review Insight Digest</option>
                  <option value="return_policy">Return Policy Guidance</option>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="chunkSizeChars">Chunk Size (chars)</Label>
                  <Input
                    id="chunkSizeChars"
                    type="number"
                    min={200}
                    max={4000}
                    value={chunkSizeChars}
                    onChange={(e) => setChunkSizeChars(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="chunkOverlapChars">Overlap (chars)</Label>
                  <Input
                    id="chunkOverlapChars"
                    type="number"
                    min={0}
                    max={500}
                    value={chunkOverlapChars}
                    onChange={(e) => setChunkOverlapChars(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="docContent">Markdown / Step Content</Label>
                <Textarea
                  id="docContent"
                  rows={7}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="## Step 1: Clean charging contacts&#10;Place both earbuds in charging case..."
                  required
                />
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={isPending} className="flex-1">
                  {isPending
                    ? "Saving..."
                    : editingDocId
                      ? "Save Update & Re-chunk"
                      : "Publish & Index"}
                </Button>
                {editingDocId ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isPending}
                    onClick={resetForm}
                  >
                    Cancel
                  </Button>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Indexed Knowledge Documents ({documents.length})</CardTitle>
              <CardDescription>
                Retrieved strictly scoped to this merchant tenant during return resolution. Unpublished docs are excluded from retrieval.
              </CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {documents.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-muted-foreground">
                  No knowledge documents published yet.
                </div>
              ) : (
                documents.map((doc) => (
                  <div key={doc.id} className="px-5 py-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {doc.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="accent">
                          {doc.sourceType.replaceAll("_", " ")}
                        </Badge>
                        {doc.productName ? (
                          <Badge tone="neutral">{doc.productName}</Badge>
                        ) : (
                          <Badge tone="neutral">Global</Badge>
                        )}
                        <Badge tone={doc.isPublished ? "success" : "warning"}>
                          {doc.isPublished ? "published" : "unpublished"}
                        </Badge>
                        <Badge tone="neutral">
                          v{doc.version ?? 1} · {doc.chunkCount ?? 1} chunk(s)
                        </Badge>
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground whitespace-pre-line">
                      {doc.content}
                    </p>
                    {doc.lastIndexError ? (
                      <p className="text-[11px] text-rose-700 font-mono">
                        Index error: {doc.lastIndexError}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <p className="font-mono text-[11px] text-muted-foreground">
                        slug: {doc.slug} · index: {doc.indexingStatus ?? "keyword_only"} · updated{" "}
                        {new Date(doc.updatedAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => startEditing(doc)}
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleTogglePublish(doc)}
                        >
                          {doc.isPublished ? (
                            <>
                              <EyeOff className="h-3 w-3" />
                              Unpublish
                            </>
                          ) : (
                            <>
                              <Eye className="h-3 w-3" />
                              Publish
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleDelete(doc)}
                        >
                          <Trash2 className="h-3 w-3 text-rose-700" />
                          Delete
                        </Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
