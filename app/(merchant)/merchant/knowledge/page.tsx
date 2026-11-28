import { Suspense } from "react";
import { KnowledgeEditorClient } from "@/components/merchant/knowledge-editor-client";
import { getMerchantPolicyAndKnowledge } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function KnowledgeContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const data = await getMerchantPolicyAndKnowledge(membership.merchantId);

  return (
    <KnowledgeEditorClient
      documents={data.documents}
      products={data.products}
      indexStats={data.indexStats}
    />
  );
}

export default function MerchantKnowledgePage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading knowledge base...
        </div>
      }
    >
      <KnowledgeContent />
    </Suspense>
  );
}
