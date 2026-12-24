import Link from "next/link";
import { connection } from "next/server";

import { formatPhone } from "@/components/chat/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db";
import { ADMIN_LIST_LIMIT, type NudgeCandidateRow } from "@/lib/admin/contracts";
import { listNudgeCandidates } from "@/server/nudges/service";
import { formatAdminTime } from "./format";
import { SendNudgeButton } from "./send-nudge-button";

const STATUS: Record<NudgeCandidateRow["status"], { label: string; variant: "default" | "secondary" | "outline" }> = {
  can_nudge: { label: "Can nudge", variant: "default" },
  awaiting_reply: { label: "Waiting for reply", variant: "secondary" },
  signed_up: { label: "Signed up", variant: "secondary" },
  no_program: { label: "No program known", variant: "outline" },
  not_interested: { label: "Not interested", variant: "outline" },
};

/** Server component: reads the database on every request, so it must sit inside <Suspense>. */
export async function NudgesTable() {
  await connection();
  const rows = await listNudgeCandidates(getDb(), ADMIN_LIST_LIMIT);

  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No past contacts yet.</p>;
  }

  return (
    <Table>
      <TableCaption>
        {rows.length === ADMIN_LIST_LIMIT ? `Showing ${ADMIN_LIST_LIMIT} contacts.` : `${rows.length} contact(s).`}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Person</TableHead>
          <TableHead>Interested in</TableHead>
          <TableHead>Details known</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="sr-only">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.contactId} className="align-top">
            <TableCell className="space-y-0.5">
              <p className="font-medium">{row.fullName ?? "Name unknown"}</p>
              <p className="whitespace-nowrap text-muted-foreground">{formatPhone(row.phone)}</p>
            </TableCell>
            <TableCell>{row.interestedProgram ?? <span className="text-muted-foreground">Unknown</span>}</TableCell>
            <TableCell className="whitespace-nowrap">{row.detailsKnown} of 4</TableCell>
            <TableCell className="space-y-1">
              <Badge variant={STATUS[row.status].variant}>{STATUS[row.status].label}</Badge>
              {row.lastNudgedAt && (
                <p className="text-xs whitespace-nowrap text-muted-foreground">
                  last nudged {formatAdminTime(row.lastNudgedAt)}
                </p>
              )}
            </TableCell>
            <TableCell className="space-y-1">
              {row.status === "can_nudge" && <SendNudgeButton contactId={row.contactId} />}
              {row.conversationId && (
                <Button variant="link" size="sm" nativeButton={false} render={<Link href={`/chat/${row.conversationId}`} />}>
                  Open chat
                </Button>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
