import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// drizzle-kit runs outside Next.js, so it does not get Next's automatic .env
// loading. Node's built-in loader reads the same .env file.
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

// Migrations need a direct connection, not a pooler (Neon docs). On Vercel with
// Neon, DATABASE_URL is pooled and DATABASE_URL_UNPOOLED is direct; locally
// only DATABASE_URL is set, and it is direct.
const databaseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env first.");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: databaseUrl },
  strict: true,
  verbose: true,
});
