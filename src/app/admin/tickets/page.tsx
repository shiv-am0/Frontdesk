import type { Metadata } from "next";
import { Suspense } from "react";

import { TableSkeleton } from "@/components/admin/table-skeleton";
import { TicketsTable } from "@/components/admin/tickets-table";

export const metadata: Metadata = { title: "Tickets · Frontdesk admin" };

export default function TicketsPage() {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Support tickets</h2>
        <p className="text-sm text-muted-foreground">
          Problems reported by enrolled learners, newest first. Later messages about a problem are added to its ticket.
        </p>
      </div>
      {/* The table reads the database per request; the heading above is prerendered. */}
      <Suspense fallback={<TableSkeleton />}>
        <TicketsTable />
      </Suspense>
    </section>
  );
}
