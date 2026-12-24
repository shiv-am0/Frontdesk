"use client";

import { CheckIcon } from "lucide-react";
import { useFormStatus } from "react-dom";

import { resolveTicketAction } from "@/app/admin/tickets/actions";
import { Button } from "@/components/ui/button";

/** "Mark resolved" for one open ticket. A plain form, so it is a Server Action call. */
export function ResolveTicketButton({ ticketNumber }: { ticketNumber: number }) {
  return (
    <form action={resolveTicketAction}>
      <input type="hidden" name="ticketNumber" value={ticketNumber} />
      <SubmitButton />
    </form>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus(); // true while the action runs
  return (
    <Button type="submit" variant="outline" size="sm" disabled={pending}>
      <CheckIcon />
      {pending ? "Resolving…" : "Mark resolved"}
    </Button>
  );
}
