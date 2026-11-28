import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath, quiet: true });
} else {
  config({ quiet: true });
}

async function main() {
  const [{ db }, { merchants }, { getMerchantKnowledgeIndexStats, indexMerchantKnowledgeChunks }] =
    await Promise.all([
      import("@/db"),
      import("@/db/schema"),
      import("@/ai/retrieval/indexing"),
    ]);

  const forceReindex = process.argv.includes("--force");
  const allMerchants = await db
    .select({ id: merchants.id, slug: merchants.slug, name: merchants.name })
    .from(merchants);

  const report = [];
  for (const m of allMerchants) {
    if (m.slug.startsWith("p15-")) continue;
    const before = await getMerchantKnowledgeIndexStats(m.id);
    const syncRes = await indexMerchantKnowledgeChunks({
      merchantId: m.id,
      forceReindex,
    });
    const after = await getMerchantKnowledgeIndexStats(m.id);
    report.push({
      slug: m.slug,
      name: m.name,
      status: syncRes.status,
      indexedCount: syncRes.indexedCount,
      skippedCount: syncRes.skippedCount,
      failedCount: syncRes.failedCount,
      embeddingSpaceId: syncRes.embeddingSpaceId,
      embeddingDimensions: syncRes.embeddingDimensions,
      compatibleBefore: `${before.compatibleChunks}/${before.totalChunks}`,
      compatibleAfter: `${after.compatibleChunks}/${after.totalChunks}`,
      fallbackReasons: syncRes.fallbackReasons,
    });
  }

  console.log(JSON.stringify({ indexedAt: new Date().toISOString(), report }, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error("Knowledge embedding sync failed:", err);
  process.exit(1);
});
