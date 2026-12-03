import { config } from "dotenv";
import { resolve } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool, closeDb } from "./client.js";

config({ path: resolve(process.cwd(), "../../.env") });
config();

async function main() {
  console.log("→ A garantir extensão pgvector...");
  await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
  console.log("→ A aplicar migrações...");
  await migrate(db, { migrationsFolder: resolve(process.cwd(), "drizzle") });
  console.log("✓ Migrações aplicadas");
  await closeDb();
}

main().catch(async (error) => {
  console.error("✗ Falha na migração:", error);
  await closeDb();
  process.exit(1);
});
