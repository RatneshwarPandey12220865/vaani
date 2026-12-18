import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "postgres://vaani:vaani@localhost:5433/vaani";

async function main() {
  const client = postgres(url, { max: 1 });
  // pgvector must exist before the kb_chunks table is created.
  await client`CREATE EXTENSION IF NOT EXISTS vector`;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await client.end();
  console.log("migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
