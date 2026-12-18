/** Production migration entry (bundled into dist/migrate.js). Dev uses `npm run db:migrate`. */
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const client = postgres(process.env.DATABASE_URL ?? "postgres://vaani:vaani@localhost:5433/vaani", { max: 1 });
try {
  await client`CREATE EXTENSION IF NOT EXISTS vector`;
  await migrate(drizzle(client), { migrationsFolder: process.env.MIGRATIONS_DIR ?? "./drizzle" });
  console.log("migrations applied");
} finally {
  await client.end();
}
