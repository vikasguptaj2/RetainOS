"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BookPlus } from "lucide-react";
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
import { createKnowledgeDocAction } from "@/features/merchants/actions";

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
}: {
  documents: KnowledgeDocRow[];
  products: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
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
        setBanner({
          tone: "success",
          text: `Published "${title}" and chunked into PostgreSQL full-text search indexes.`,
        });
        setTitle("");
        setContent("");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Product Knowledge Base (RAG Index)
        </h1>
        <p className="text-xs text-muted-foreground">
          Documents published here are automatically split into paragraph chunks and indexed with PostgreSQL weighted tsvector triggers for grounded customer troubleshooting.
        </p>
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
