import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

// Load .env.local eagerly before test modules import server/DB singletons
const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath, quiet: true });
}
