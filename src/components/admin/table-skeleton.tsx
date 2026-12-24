import { Skeleton } from "@/components/ui/skeleton";

/** Shown while an admin table loads from the database. */
export function TableSkeleton() {
  return (
    <div className="space-y-2 py-2" aria-label="Loading">
      {[0, 1, 2, 3].map((row) => (
        <Skeleton key={row} className="h-9 w-full" />
      ))}
    </div>
  );
}
