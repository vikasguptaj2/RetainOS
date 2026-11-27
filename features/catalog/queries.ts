import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  inventory,
  merchants,
  productImages,
  productReviews,
  products,
  productVariants,
} from "@/db/schema";

export interface StorefrontVariantDTO {
  id: string;
  sku: string;
  title: string;
  optionValues: Record<string, string>;
  compatibilityGroup: string | null;
  priceCents: number;
  compareAtPriceCents: number | null;
  currency: string;
  availableStock: number;
}

export interface StorefrontProductDTO {
  id: string;
  merchantId: string;
  merchantSlug: string;
  merchantName: string;
  categorySlug: string;
  categoryName: string;
  slug: string;
  name: string;
  shortDescription: string;
  description: string;
  brand: string;
  imageUrl: string;
  isReturnable: boolean;
  returnWindowDays: number;
  specs: Record<string, unknown>;
  variants: StorefrontVariantDTO[];
  minPriceCents: number;
  maxPriceCents: number;
  totalAvailableStock: number;
  averageRating: number | null;
  reviewCount: number;
}

export interface StorefrontCategoryDTO {
  id: string;
  slug: string;
  name: string;
  description: string | null;
}

export interface StorefrontMerchantDTO {
  id: string;
  slug: string;
  name: string;
  brandColor: string;
  currency: string;
}

export async function listStorefrontMerchants(): Promise<StorefrontMerchantDTO[]> {
  return db
    .select({
      id: merchants.id,
      slug: merchants.slug,
      name: merchants.name,
      brandColor: merchants.brandColor,
      currency: merchants.currency,
    })
    .from(merchants)
    .orderBy(merchants.name);
}

export async function listStorefrontCatalog(params?: {
  merchantSlug?: string;
  categorySlug?: string;
  search?: string;
}): Promise<{
  merchant: StorefrontMerchantDTO | null;
  merchants: StorefrontMerchantDTO[];
  categories: StorefrontCategoryDTO[];
  products: StorefrontProductDTO[];
}> {
  const allMerchants = await listStorefrontMerchants();
  const activeSlug = params?.merchantSlug || "apexpulse";
  const activeMerchant =
    allMerchants.find((m) => m.slug === activeSlug) ?? allMerchants[0] ?? null;

  if (!activeMerchant) {
    return { merchant: null, merchants: [], categories: [], products: [] };
  }

  const [categoryRows, productRows] = await Promise.all([
    db
      .select({
        id: categories.id,
        slug: categories.slug,
        name: categories.name,
        description: categories.description,
      })
      .from(categories)
      .where(eq(categories.merchantId, activeMerchant.id))
      .orderBy(categories.sortOrder),
    db
      .select({
        id: products.id,
        merchantId: products.merchantId,
        categoryId: products.categoryId,
        categorySlug: categories.slug,
        categoryName: categories.name,
        slug: products.slug,
        name: products.name,
        shortDescription: products.shortDescription,
        description: products.description,
        brand: products.brand,
        specsJson: products.specsJson,
        isReturnable: products.isReturnable,
        returnWindowDays: products.returnWindowDays,
      })
      .from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          eq(products.merchantId, activeMerchant.id),
          eq(products.isActive, true),
          params?.categorySlug
            ? eq(categories.slug, params.categorySlug)
            : undefined,
          params?.search
            ? or(
                ilike(products.name, `%${params.search}%`),
                ilike(products.shortDescription, `%${params.search}%`),
                ilike(products.brand, `%${params.search}%`)
              )
            : undefined
        )
      )
      .orderBy(products.name),
  ]);

  if (productRows.length === 0) {
    return {
      merchant: activeMerchant,
      merchants: allMerchants,
      categories: categoryRows,
      products: [],
    };
  }

  const [variantRows, imageRows, reviewStats] = await Promise.all([
    db
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        sku: productVariants.sku,
        title: productVariants.title,
        optionValuesJson: productVariants.optionValuesJson,
        compatibilityGroup: productVariants.compatibilityGroup,
        priceCents: productVariants.priceCents,
        compareAtPriceCents: productVariants.compareAtPriceCents,
        currency: productVariants.currency,
        quantityOnHand: inventory.quantityOnHand,
        quantityReserved: inventory.quantityReserved,
      })
      .from(productVariants)
      .leftJoin(inventory, eq(productVariants.id, inventory.variantId))
      .where(
        and(
          eq(productVariants.merchantId, activeMerchant.id),
          eq(productVariants.isActive, true)
        )
      ),
    db
      .select({
        productId: productImages.productId,
        url: productImages.url,
        isPrimary: productImages.isPrimary,
      })
      .from(productImages)
      .where(eq(productImages.merchantId, activeMerchant.id)),
    db
      .select({
        productId: productReviews.productId,
        avgRating: sql<number>`round(avg(${productReviews.rating})::numeric, 1)::float`,
        reviewCount: sql<number>`count(*)::int`,
      })
      .from(productReviews)
      .where(eq(productReviews.merchantId, activeMerchant.id))
      .groupBy(productReviews.productId),
  ]);

  const variantsByProduct = new Map<string, StorefrontVariantDTO[]>();
  for (const row of variantRows) {
    const availableStock = Math.max(
      0,
      (row.quantityOnHand ?? 0) - (row.quantityReserved ?? 0)
    );
    const list = variantsByProduct.get(row.productId) ?? [];
    list.push({
      id: row.id,
      sku: row.sku,
      title: row.title,
      optionValues: row.optionValuesJson,
      compatibilityGroup: row.compatibilityGroup,
      priceCents: row.priceCents,
      compareAtPriceCents: row.compareAtPriceCents,
      currency: row.currency,
      availableStock,
    });
    variantsByProduct.set(row.productId, list);
  }

  const imageByProduct = new Map<string, string>();
  for (const img of imageRows) {
    if (!imageByProduct.has(img.productId) || img.isPrimary) {
      imageByProduct.set(img.productId, img.url);
    }
  }

  const reviewByProduct = new Map<
    string,
    { avgRating: number; reviewCount: number }
  >();
  for (const r of reviewStats) {
    reviewByProduct.set(r.productId, {
      avgRating: Number(r.avgRating),
      reviewCount: Number(r.reviewCount),
    });
  }

  const items: StorefrontProductDTO[] = productRows.map((p) => {
    const variants = variantsByProduct.get(p.id) ?? [];
    const prices = variants.map((v) => v.priceCents);
    const minPriceCents = prices.length ? Math.min(...prices) : 0;
    const maxPriceCents = prices.length ? Math.max(...prices) : 0;
    const totalAvailableStock = variants.reduce(
      (sum, v) => sum + v.availableStock,
      0
    );
    const rev = reviewByProduct.get(p.id);

    return {
      id: p.id,
      merchantId: p.merchantId,
      merchantSlug: activeMerchant.slug,
      merchantName: activeMerchant.name,
      categorySlug: p.categorySlug,
      categoryName: p.categoryName,
      slug: p.slug,
      name: p.name,
      shortDescription: p.shortDescription,
      description: p.description,
      brand: p.brand,
      imageUrl: imageByProduct.get(p.id) ?? "/images/products/pulsebuds-pro.svg",
      isReturnable: p.isReturnable,
      returnWindowDays: p.returnWindowDays ?? 30,
      specs: p.specsJson as Record<string, unknown>,
      variants,
      minPriceCents,
      maxPriceCents,
      totalAvailableStock,
      averageRating: rev?.avgRating ?? null,
      reviewCount: rev?.reviewCount ?? 0,
    };
  });

  return {
    merchant: activeMerchant,
    merchants: allMerchants,
    categories: categoryRows,
    products: items,
  };
}

export async function getStorefrontProductBySlug(
  productSlug: string,
  merchantSlug: string = "apexpulse"
) {
  const catalog = await listStorefrontCatalog({ merchantSlug });
  const product = catalog.products.find((p) => p.slug === productSlug) ?? null;

  if (!product) {
    return null;
  }

  const reviews = await db
    .select({
      id: productReviews.id,
      authorName: productReviews.authorName,
      rating: productReviews.rating,
      title: productReviews.title,
      body: productReviews.body,
      verifiedPurchase: productReviews.verifiedPurchase,
      sentimentTagsJson: productReviews.sentimentTagsJson,
      createdAt: productReviews.createdAt,
    })
    .from(productReviews)
    .where(eq(productReviews.productId, product.id))
    .orderBy(desc(productReviews.createdAt));

  return {
    merchant: catalog.merchant!,
    product,
    reviews,
    relatedProducts: catalog.products
      .filter(
        (p) => p.id !== product.id && p.categorySlug === product.categorySlug
      )
      .slice(0, 3),
  };
}
