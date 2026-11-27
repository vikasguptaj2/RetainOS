import { Suspense } from "react";
import { RootCausePanel } from "@/components/merchant/root-cause-panel";
import { listMerchantRootCauseFindings } from "@/features/analytics/root-cause";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function RootCauseContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const findings = await listMerchantRootCauseFindings(membership.merchantId);

  return <RootCausePanel findings={findings} />;
}

export default function MerchantRootCausePage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading root cause intelligence...
        </div>
      }
    >
      <RootCauseContent />
    </Suspense>
  );
}
