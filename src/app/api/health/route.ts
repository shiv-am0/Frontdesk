import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/db";

/** Liveness + database check: GET /api/health */
export async function GET() {
  // With Cache Components enabled, this marks the handler as request-time so the
  // check runs on every call instead of being prerendered at build time.
  await connection();

  // Which commit is live, on Vercel (set automatically there); absent locally.
  const version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);

  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ status: "ok", db: "ok", ...(version && { version }) });
  } catch (error) {
    // Log only the message: driver errors can echo connection details.
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: "health.db_check_failed", message }));
    return Response.json({ status: "error", db: "unreachable", ...(version && { version }) }, { status: 503 });
  }
}
