import "server-only";
import { cache } from "react";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  customers,
  merchantMembers,
  merchants,
  profiles,
} from "@/db/schema";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface MerchantMembershipSummary {
  memberId: string;
  merchantId: string;
  merchantSlug: string;
  merchantName: string;
  currency: string;
  role: "owner" | "admin" | "ops_manager" | "support_agent";
}

export interface CustomerAccountSummary {
  customerId: string;
  merchantId: string;
  merchantSlug: string;
  merchantName: string;
  email: string;
  fullName: string;
}

export interface AuthenticatedViewer {
  userId: string;
  email: string;
  fullName: string;
  defaultRole: "customer" | "merchant" | "admin";
  merchantMemberships: MerchantMembershipSummary[];
  customerAccounts: CustomerAccountSummary[];
}

/**
 * Resolves the verified Supabase Auth user and database-backed authorization
 * memberships for the current request. Memoized per React render pass.
 * Never trusts client-supplied roles or user IDs.
 */
export const getCurrentViewer = cache(
  async (): Promise<AuthenticatedViewer | null> => {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user || !user.email) {
      return null;
    }

    let [profile] = await db
      .select({
        id: profiles.id,
        email: profiles.email,
        fullName: profiles.fullName,
        defaultRole: profiles.defaultRole,
      })
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1);

    if (!profile) {
      const derivedName =
        typeof user.user_metadata?.full_name === "string" &&
        user.user_metadata.full_name.trim().length > 0
          ? user.user_metadata.full_name.trim()
          : user.email.split("@")[0];

      const [inserted] = await db
        .insert(profiles)
        .values({
          id: user.id,
          email: user.email.toLowerCase(),
          fullName: derivedName,
          defaultRole: "customer",
        })
        .onConflictDoUpdate({
          target: profiles.id,
          set: {
            email: user.email.toLowerCase(),
            updatedAt: new Date(),
          },
        })
        .returning({
          id: profiles.id,
          email: profiles.email,
          fullName: profiles.fullName,
          defaultRole: profiles.defaultRole,
        });

      profile = inserted;
    }

    const [memberships, customerRows] = await Promise.all([
      db
        .select({
          memberId: merchantMembers.id,
          merchantId: merchants.id,
          merchantSlug: merchants.slug,
          merchantName: merchants.name,
          currency: merchants.currency,
          role: merchantMembers.role,
        })
        .from(merchantMembers)
        .innerJoin(merchants, eq(merchantMembers.merchantId, merchants.id))
        .where(
          and(
            eq(merchantMembers.profileId, user.id),
            eq(merchantMembers.isActive, true)
          )
        ),
      db
        .select({
          customerId: customers.id,
          merchantId: merchants.id,
          merchantSlug: merchants.slug,
          merchantName: merchants.name,
          email: customers.email,
          fullName: customers.fullName,
        })
        .from(customers)
        .innerJoin(merchants, eq(customers.merchantId, merchants.id))
        .where(eq(customers.profileId, user.id)),
    ]);

    return {
      userId: profile.id,
      email: profile.email,
      fullName: profile.fullName,
      defaultRole: profile.defaultRole,
      merchantMemberships: memberships,
      customerAccounts: customerRows,
    };
  }
);
