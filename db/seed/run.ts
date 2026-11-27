import "@/db/seed/env";
import { runSeed } from "@/db/seed/seed";

runSeed()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("[RetainOS Seed] Failed:", err);
    process.exit(1);
  });
