import { Suspense } from "react";
import { MerchantSettingsClient } from "@/components/merchant/merchant-settings-client";
import { getMerchantSettingsAndNotifications } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function MerchantSettingsContent() {
  const { viewer, membership } = await requireMerchantAccess({
    redirectOnFail: true,
  });

  const data = await getMerchantSettingsAndNotifications(
    membership.merchantId,
    viewer.userId
  );

  const settings = data.settings ?? {
    storefrontTagline: "Precision hardware with transparent resolution.",
    supportHours: "Mon–Fri, 9am–6pm EST",
    maxEvidenceUploadMb: 10,
    allowCustomerSelfSkipTroubleshooting: true,
    autoEscalateHighValueCents: 25000,
  };

  return (
    <MerchantSettingsClient
      merchantName={membership.merchantName}
      settings={settings}
      notifications={data.notifications}
    />
  );
}

export default function MerchantSettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading merchant settings...
        </div>
      }
    >
      <MerchantSettingsContent />
    </Suspense>
  );
}
