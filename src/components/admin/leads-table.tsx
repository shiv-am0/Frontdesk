import Link from "next/link";
import { connection } from "next/server";

import { formatPhone } from "@/components/chat/format";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db";
import { ADMIN_LIST_LIMIT } from "@/lib/admin/contracts";
import { listLeads } from "@/server/admin/queries";
import { formatAdminTime, formatYears } from "./format";

/** Server component: reads the database on every request, so it must sit inside <Suspense>. */
export async function LeadsTable() {
  await connection();
  const leads = await listLeads(getDb(), ADMIN_LIST_LIMIT);

  if (leads.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No leads yet. Ask the bot to join a program.</p>;
  }

  return (
    <Table>
      <TableCaption>
        {leads.length === ADMIN_LIST_LIMIT ? `Showing the latest ${ADMIN_LIST_LIMIT} leads.` : `${leads.length} lead(s).`}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Created</TableHead>
          <TableHead>Program</TableHead>
          <TableHead>Person</TableHead>
          <TableHead>Experience</TableHead>
          <TableHead>Current role</TableHead>
          <TableHead className="sr-only">Chat</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {leads.map((lead) => (
          <TableRow key={lead.id} className="align-top">
            <TableCell className="whitespace-nowrap text-muted-foreground">{formatAdminTime(lead.createdAt)}</TableCell>
            <TableCell>{lead.program}</TableCell>
            <TableCell className="space-y-0.5">
              <p className="font-medium">{lead.fullName}</p>
              <p className="text-muted-foreground">{lead.email}</p>
              <p className="whitespace-nowrap text-muted-foreground">{formatPhone(lead.phone)}</p>
            </TableCell>
            <TableCell className="whitespace-nowrap">{formatYears(lead.yearsExperience)}</TableCell>
            <TableCell className="max-w-56 min-w-36 whitespace-normal">{lead.currentPosition}</TableCell>
            <TableCell>
              <Button variant="link" size="sm" nativeButton={false} render={<Link href={`/chat/${lead.conversationId}`} />}>
                Open chat
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
