import Link from "next/link";
import { connection } from "next/server";

import { formatPhone } from "@/components/chat/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db";
import { ADMIN_LIST_LIMIT, type TicketRow } from "@/lib/admin/contracts";
import { ticketRef } from "@/lib/ticket-ref";
import { listTickets } from "@/server/admin/queries";
import { formatAdminTime } from "./format";
import { ResolveTicketButton } from "./resolve-ticket-button";

const CATEGORY_LABELS: Record<TicketRow["category"], string> = {
  login: "Login",
  payment: "Payment",
  recording: "Recording",
  other: "Other",
};

/** Server component: reads the database on every request, so it must sit inside <Suspense>. */
export async function TicketsTable() {
  await connection();
  const tickets = await listTickets(getDb(), ADMIN_LIST_LIMIT);

  if (tickets.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No tickets yet. Report a problem as an enrolled learner (e.g. +91 98000 00001).
      </p>
    );
  }

  return (
    <Table>
      <TableCaption>
        {tickets.length === ADMIN_LIST_LIMIT
          ? `Showing the latest ${ADMIN_LIST_LIMIT} tickets.`
          : `${tickets.length} ticket(s).`}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Ticket</TableHead>
          <TableHead>Learner</TableHead>
          <TableHead>Problem</TableHead>
          <TableHead>Updated</TableHead>
          <TableHead className="sr-only">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tickets.map((ticket) => (
          <TableRow key={ticket.ticketNumber} className="align-top">
            <TableCell className="space-y-1">
              <p className="font-mono font-medium">{ticketRef(ticket.ticketNumber)}</p>
              <div className="flex gap-1">
                <Badge variant="outline">{CATEGORY_LABELS[ticket.category]}</Badge>
                <Badge variant={ticket.status === "open" ? "default" : "secondary"}>{ticket.status}</Badge>
              </div>
            </TableCell>
            <TableCell className="space-y-0.5">
              <p className="font-medium">{ticket.learner.fullName ?? "Name unknown"}</p>
              <p className="text-muted-foreground">{formatPhone(ticket.learner.phone)}</p>
              <p className="text-muted-foreground">
                {ticket.learner.enrollment
                  ? `${ticket.learner.enrollment.program} · ${ticket.learner.enrollment.cohort}`
                  : "Not enrolled"}
              </p>
            </TableCell>
            <TableCell className="max-w-md min-w-64 space-y-1 whitespace-normal">
              <p>{ticket.summary}</p>
              {ticket.details && (
                <p className="whitespace-pre-line text-muted-foreground">{ticket.details}</p>
              )}
            </TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              <p>{formatAdminTime(ticket.updatedAt)}</p>
              {ticket.updatedAt !== ticket.createdAt && <p className="text-xs">opened {formatAdminTime(ticket.createdAt)}</p>}
            </TableCell>
            <TableCell className="space-y-1">
              {ticket.status === "open" && <ResolveTicketButton ticketNumber={ticket.ticketNumber} />}
              <Button variant="link" size="sm" nativeButton={false} render={<Link href={`/chat/${ticket.conversationId}`} />}>
                Open chat
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
