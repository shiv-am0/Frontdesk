"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { getDb } from "@/db";
import { resolveTicket } from "@/server/admin/tickets";

const ticketNumberField = z.coerce.number().int().positive();

/** Form action behind "Mark resolved" on the tickets page. No sign-in: demo admin (see docs/decisions.md). */
export async function resolveTicketAction(formData: FormData): Promise<void> {
  const ticketNumber = ticketNumberField.parse(formData.get("ticketNumber"));
  await resolveTicket(getDb(), ticketNumber);
  refresh(); // re-render the tickets table with the new status
}
