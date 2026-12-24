import type { Metadata } from "next";
import { Suspense } from "react";

import { LeadsTable } from "@/components/admin/leads-table";
import { TableSkeleton } from "@/components/admin/table-skeleton";

export const metadata: Metadata = { title: "Leads · Frontdesk admin" };

export default function LeadsPage() {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Leads</h2>
        <p className="text-sm text-muted-foreground">Complete sign-ups collected by the bot, newest first.</p>
      </div>
      {/* The table reads the database per request; the heading above is prerendered. */}
      <Suspense fallback={<TableSkeleton />}>
        <LeadsTable />
      </Suspense>
    </section>
  );
}
