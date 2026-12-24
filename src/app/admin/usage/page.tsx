import type { Metadata } from "next";
import { Suspense } from "react";

import { TableSkeleton } from "@/components/admin/table-skeleton";
import { UsageReport } from "@/components/admin/usage-report";

export const metadata: Metadata = { title: "Usage · Frontdesk admin" };

export default function UsagePage() {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">LLM usage and cost</h2>
        <p className="text-sm text-muted-foreground">
          Where the money goes: every LLM call&apos;s cost as reported by OpenRouter, grouped by period, step, model,
          bot action, day and chat. With BYOK, each call is charged to the key that sent the message.
        </p>
      </div>
      {/* The report reads the database per request; the heading above is prerendered. */}
      <Suspense fallback={<TableSkeleton />}>
        <UsageReport />
      </Suspense>
    </section>
  );
}
