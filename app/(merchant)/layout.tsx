import { Suspense } from "react";
import { MerchantShell } from "@/components/merchant/merchant-shell";
import { signOutAction } from "@/features/authentication/actions";
import { getMerchantSettingsAndNotifications } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function MerchantLayoutInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const { viewer, membership } = await requireMerchantAccess({
    redirectOnFail: true,
  });

  const { unreadCount } = await getMerchantSettingsAndNotifications(
    membership.merchantId,
    viewer.userId
  );

  return (
    <MerchantShell
      merchantName={membership.merchantName}
      merchantSlug={membership.merchantSlug}
      memberRole={membership.role}
      userEmail={viewer.email}
      unreadNotificationsCount={unreadCount}
      signOutAction={signOutAction}
    >
      {children}
    </MerchantShell>
  );
}

export default function MerchantLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center text-xs text-muted-foreground">
          Loading merchant workspace...
        </div>
      }
    >
      <MerchantLayoutInner>{children}</MerchantLayoutInner>
    </Suspense>
  );
}
