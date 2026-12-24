import type { Metadata } from "next";
import { Suspense } from "react";

import { NudgesTable } from "@/components/admin/nudges-table";
import { TableSkeleton } from "@/components/admin/table-skeleton";

export const metadata: Metadata = { title: "Nudges · Frontdesk admin" };

export default function NudgesPage() {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Nudges</h2>
        <p className="text-sm text-muted-foreground">
          Past contacts who haven&apos;t signed up. A nudge invites them back to the program they were interested in;
          &quot;yes&quot; continues their sign-up with the details we already have, &quot;no&quot; means we never message
          them again.
        </p>
      </div>
      {/* The table reads the database per request; the heading above is prerendered. */}
      <Suspense fallback={<TableSkeleton />}>
        <NudgesTable />
      </Suspense>
    </section>
  );
}
