import { Suspense } from "react";
import { PolicyEditorClient } from "@/components/merchant/policy-editor-client";
import { EmptyState } from "@/components/shared/state-blocks";
import { getMerchantPolicyAndKnowledge } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function PoliciesContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const { policy } = await getMerchantPolicyAndKnowledge(membership.merchantId);

  if (!policy) {
    return (
      <EmptyState
        title="No default return policy found"
        description="Contact database administrator or re-run seed script to initialize merchant return policies."
      />
    );
  }

  return <PolicyEditorClient policy={policy} />;
}

export default function MerchantPoliciesPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading return policies...
        </div>
      }
    >
      <PoliciesContent />
    </Suspense>
  );
}
