"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewerForApi } from "@/lib/auth/guards";
import {
  createSimulatedOrder,
  markCustomerOrderDelivered,
} from "@/features/orders/service";

export interface CheckoutActionState {
  error?: string;
}

export async function placeSimulatedOrderAction(
  payload: {
    merchantSlug: string;
    items: Array<{ variantId: string; quantity: number }>;
    shippingAddress: {
      recipientName: string;
      line1: string;
      line2?: string;
      city: string;
      state: string;
      postalCode: string;
      countryCode: string;
    };
    deliverImmediately: boolean;
    idempotencyKey: string;
  }
): Promise<CheckoutActionState & { orderId?: string }> {
  try {
    const viewer = await requireViewerForApi();
    const result = await createSimulatedOrder(
      viewer,
      {
        merchantSlug: payload.merchantSlug,
        items: payload.items,
        shippingAddress: payload.shippingAddress,
        idempotencyKey: payload.idempotencyKey,
      },
      { deliverImmediately: payload.deliverImmediately }
    );
    revalidatePath("/account/orders");
    revalidatePath("/store");
    return { orderId: result.orderId };
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "Unable to place simulated order.",
    };
  }
}

export async function simulateOrderDeliveryAction(formData: FormData) {
  const orderId = String(formData.get("orderId") ?? "");
  const viewer = await requireViewerForApi();
  await markCustomerOrderDelivered(viewer, orderId);
  revalidatePath(`/account/orders/${orderId}`);
  revalidatePath("/account/orders");
  redirect(`/account/orders/${orderId}`);
}
