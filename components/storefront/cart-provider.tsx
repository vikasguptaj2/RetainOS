"use client";

import { createContext, use, useSyncExternalStore, type ReactNode } from "react";

export interface CartItem {
  variantId: string;
  productId: string;
  productSlug: string;
  productName: string;
  variantTitle: string;
  sku: string;
  merchantSlug: string;
  merchantName: string;
  priceCents: number;
  currency: string;
  imageUrl: string;
  quantity: number;
  maxStock: number;
}

interface CartActions {
  addItem: (item: Omit<CartItem, "quantity">, quantity?: number) => void;
  updateQuantity: (variantId: string, quantity: number) => void;
  removeItem: (variantId: string) => void;
  clearCart: () => void;
}

interface CartContextValue extends CartActions {
  items: CartItem[];
  merchantSlug: string | null;
  itemCount: number;
  subtotalCents: number;
}

const CartContext = createContext<CartActions | null>(null);
const CART_STORAGE_KEY = "retainos.demo.cart.v1";
const CART_CHANGE_EVENT = "retainos:cart-change";
const EMPTY_CART: CartItem[] = [];

let cachedRaw: string | null = null;
let cachedParsed: CartItem[] = EMPTY_CART;

function getCartSnapshot(): CartItem[] {
  if (typeof window === "undefined") return EMPTY_CART;
  try {
    const raw = window.sessionStorage.getItem(CART_STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    if (!raw) {
      cachedParsed = EMPTY_CART;
      return cachedParsed;
    }
    const parsed = JSON.parse(raw);
    cachedParsed = Array.isArray(parsed) ? parsed : EMPTY_CART;
    return cachedParsed;
  } catch {
    return EMPTY_CART;
  }
}

function getServerCartSnapshot(): CartItem[] {
  return EMPTY_CART;
}

function subscribeToCart(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onChange = () => callback();
  window.addEventListener("storage", onChange);
  window.addEventListener(CART_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CART_CHANGE_EVENT, onChange);
  };
}

function writeCart(next: CartItem[]) {
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cachedParsed = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CART_STORAGE_KEY, serialized);
    } catch {
      // ignore storage write errors
    }
    window.dispatchEvent(new Event(CART_CHANGE_EVENT));
  }
}

function addCartItem(incoming: Omit<CartItem, "quantity">, quantity = 1) {
  const prev = getCartSnapshot();
  // Enforce single-merchant cart cleanly so checkout order belongs to one merchant tenant
  const sameMerchantItems =
    prev.length > 0 && prev[0].merchantSlug !== incoming.merchantSlug
      ? []
      : prev;

  const existing = sameMerchantItems.find(
    (i) => i.variantId === incoming.variantId
  );
  const next = existing
    ? sameMerchantItems.map((i) =>
        i.variantId === incoming.variantId
          ? {
              ...i,
              quantity: Math.min(i.maxStock, i.quantity + quantity),
            }
          : i
      )
    : [
        ...sameMerchantItems,
        {
          ...incoming,
          quantity: Math.max(1, Math.min(incoming.maxStock, quantity)),
        },
      ];
  writeCart(next);
}

function updateCartItemQuantity(variantId: string, quantity: number) {
  if (quantity <= 0) {
    removeCartItem(variantId);
    return;
  }
  const next = getCartSnapshot().map((i) =>
    i.variantId === variantId
      ? { ...i, quantity: Math.min(i.maxStock, Math.max(1, quantity)) }
      : i
  );
  writeCart(next);
}

function removeCartItem(variantId: string) {
  const next = getCartSnapshot().filter((i) => i.variantId !== variantId);
  writeCart(next);
}

function clearCartItems() {
  writeCart(EMPTY_CART);
}

const CART_ACTIONS: CartActions = {
  addItem: addCartItem,
  updateQuantity: updateCartItemQuantity,
  removeItem: removeCartItem,
  clearCart: clearCartItems,
};

export function CartProvider({ children }: { children: ReactNode }) {
  return (
    <CartContext.Provider value={CART_ACTIONS}>{children}</CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const actions = use(CartContext);
  if (!actions) {
    throw new Error("useCart must be used within CartProvider");
  }
  // Subscribe per consumer rather than propagating store snapshots across <Suspense>
  // from CartProvider, so late-streaming headers always hydrate against getServerCartSnapshot.
  const items = useSyncExternalStore(
    subscribeToCart,
    getCartSnapshot,
    getServerCartSnapshot
  );
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotalCents = items.reduce(
    (sum, i) => sum + i.priceCents * i.quantity,
    0
  );
  const merchantSlug = items[0]?.merchantSlug ?? null;

  return {
    ...actions,
    items,
    merchantSlug,
    itemCount,
    subtotalCents,
  };
}
