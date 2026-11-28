"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BookPlus, DatabaseZap } from "lucide-react";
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
  reindexKnowledgeEmbeddingsAction,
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
  isPublished: boolean;
  updatedAt: Date;
}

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

  const [title, setTitle] = React.useState("");
  const [productId, setProductId] = React.useState<string>("");
  const [sourceType, setSourceType] = React.useState<
    | "troubleshooting"
    | "manual"
    | "faq"
    | "product_description"
    | "review_digest"
    | "return_policy"
  >("troubleshooting");
  const [content, setContent] = React.useState("");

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

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);

    startTransition(async () => {
      const res = await createKnowledgeDocAction({
        productId: productId || null,
        sourceType,
        title,
        content,
      });

      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        const vecNote =
          res.indexResult?.status === "indexed"
            ? ` and generated ${res.indexResult.indexedCount} pgvector embedding(s)`
            : " (pgvector embeddings skipped without active credentials; FTS index active)";
        setBanner({
          tone: "success",
          text: `Published "${title}"${vecNote}.`,
        });
        setTitle("");
        setContent("");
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
            Documents published here are chunked for PostgreSQL weighted tsvector FTS and 1536d pgvector cosine search (combined via RRF).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {indexStats ? (
            <Badge
              tone={
                indexStats.totalChunks > 0 && indexStats.unembeddedChunks === 0
                  ? "success"
                  : "neutral"
              }
            >
              Vectors: {indexStats.embeddedChunks}/{indexStats.totalChunks} chunks
              {indexStats.modelsInUse.length > 0
                ? ` (${indexStats.modelsInUse[0]})`
                : ""}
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
              Publish Troubleshooting Doc
            </CardTitle>
            <CardDescription>
              Separate paragraphs with a blank line to generate granular retrieval chunks.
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
                    setSourceType(e.target.value as typeof sourceType)
                  }
                >
                  <option value="troubleshooting">Troubleshooting Steps</option>
                  <option value="manual">Product Manual</option>
                  <option value="faq">Customer FAQ</option>
                  <option value="product_description">Product Specification</option>
                  <option value="review_digest">Review Insight Digest</option>
                  <option value="return_policy">Return Policy Guidance</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="docContent">Markdown / Step Content</Label>
                <Textarea
                  id="docContent"
                  rows={7}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="1. Place both earbuds in charging case...&#10;&#10;2. Hold lid button for 10 seconds until amber LED flashes..."
                  required
                />
              </div>

              <Button type="submit" disabled={isPending} className="w-full">
                {isPending ? "Indexing..." : "Publish & Index Document"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Indexed Knowledge Documents ({documents.length})</CardTitle>
              <CardDescription>
                Retrieved strictly scoped to this merchant tenant during return resolution.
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
                      <div className="flex items-center gap-1.5">
                        <Badge tone="accent">
                          {doc.sourceType.replaceAll("_", " ")}
                        </Badge>
                        {doc.productName ? (
                          <Badge tone="neutral">{doc.productName}</Badge>
                        ) : (
                          <Badge tone="neutral">Global</Badge>
                        )}
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground whitespace-pre-line">
                      {doc.content}
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      slug: {doc.slug} · updated{" "}
                      {new Date(doc.updatedAt).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </p>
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
