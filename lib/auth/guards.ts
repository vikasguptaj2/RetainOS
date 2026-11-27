import "server-only";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { customers, merchants } from "@/db/schema";
import {
  getCurrentViewer,
  type AuthenticatedViewer,
  type CustomerAccountSummary,
  type MerchantMembershipSummary,
} from "@/lib/auth/session";
import { AppError } from "@/lib/utils/errors";

export async function requireViewerForPage(
  redirectPath?: string
): Promise<AuthenticatedViewer> {
  const viewer = await getCurrentViewer();
  if (!viewer) {
    const nextQuery = redirectPath
      ? `?next=${encodeURIComponent(redirectPath)}`
      : "";
    redirect(`/login${nextQuery}`);
  }
  return viewer;
}

export async function requireViewerForApi(): Promise<AuthenticatedViewer> {
  const viewer = await getCurrentViewer();
  if (!viewer) {
    throw new AppError("UNAUTHORIZED", "Authentication required.");
  }
  return viewer;
}

export async function requireMerchantAccess(params?: {
  merchantId?: string;
  redirectOnFail?: boolean;
}): Promise<{
  viewer: AuthenticatedViewer;
  membership: MerchantMembershipSummary;
}> {
  const viewer = params?.redirectOnFail
    ? await requireViewerForPage("/merchant")
    : await requireViewerForApi();

  if (viewer.merchantMemberships.length === 0) {
    if (params?.redirectOnFail) {
      redirect("/account?notice=merchant_access_required");
    }
    throw new AppError(
      "FORBIDDEN",
      "Merchant membership is required to access this workspace."
    );
  }

  const membership = params?.merchantId
    ? viewer.merchantMemberships.find(
        (m) => m.merchantId === params.merchantId
      )
    : viewer.merchantMemberships[0];

  if (!membership) {
    if (params?.redirectOnFail) {
      redirect("/merchant");
    }
    throw new AppError(
      "FORBIDDEN",
      "You do not have access to the requested merchant tenant."
    );
  }

  return { viewer, membership };
}

/**
 * Ensures an authenticated user has a customer record for the target merchant.
 * Safe for storefront demo shoppers registering fresh customer accounts.
 */
export async function ensureCustomerForMerchant(
  viewer: AuthenticatedViewer,
  merchantId: string
): Promise<CustomerAccountSummary> {
  const existing = viewer.customerAccounts.find(
    (c) => c.merchantId === merchantId
  );
  if (existing) {
    return existing;
  }

  const [merchant] = await db
    .select({
      id: merchants.id,
      slug: merchants.slug,
      name: merchants.name,
    })
    .from(merchants)
    .where(eq(merchants.id, merchantId))
    .limit(1);

  if (!merchant) {
    throw new AppError("NOT_FOUND", "Merchant storefront not found.");
  }

  const [byEmail] = await db
    .select()
    .from(customers)
    .where(
      and(
        eq(customers.merchantId, merchantId),
        eq(customers.email, viewer.email.toLowerCase())
      )
    )
    .limit(1);

  if (byEmail) {
    if (byEmail.profileId && byEmail.profileId !== viewer.userId) {
      throw new AppError(
        "FORBIDDEN",
        "Customer record belongs to a different account."
      );
    }
    if (!byEmail.profileId) {
      await db
        .update(customers)
        .set({ profileId: viewer.userId, updatedAt: new Date() })
        .where(eq(customers.id, byEmail.id));
    }
    return {
      customerId: byEmail.id,
      merchantId: merchant.id,
      merchantSlug: merchant.slug,
      merchantName: merchant.name,
      email: byEmail.email,
      fullName: byEmail.fullName,
    };
  }

  const [created] = await db
    .insert(customers)
    .values({
      merchantId: merchant.id,
      profileId: viewer.userId,
      email: viewer.email.toLowerCase(),
      fullName: viewer.fullName,
    })
    .returning();

  return {
    customerId: created.id,
    merchantId: merchant.id,
    merchantSlug: merchant.slug,
    merchantName: merchant.name,
    email: created.email,
    fullName: created.fullName,
  };
}
