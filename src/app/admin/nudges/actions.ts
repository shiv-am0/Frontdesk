"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { getDb } from "@/db";
import { AppError } from "@/server/errors";
import { sendNudge } from "@/server/nudges/service";

const contactIdField = z.uuid();

export type NudgeActionState = { error: string | null };

/**
 * Form action behind "Send nudge" (used with useActionState, hence the
 * previous-state argument). No sign-in: demo admin (see docs/decisions.md).
 * A refused nudge (someone opted out meanwhile, a second click) comes back
 * as a message for the button; anything else is a real error and is thrown.
 */
export async function sendNudgeAction(_previous: NudgeActionState, formData: FormData): Promise<NudgeActionState> {
  const contactId = contactIdField.safeParse(formData.get("contactId"));
  if (!contactId.success) return { error: "Unknown contact." };

  try {
    const sent = await sendNudge(getDb(), contactId.data);
    // One structured line per nudge: ids only, no names or message text.
    console.info(JSON.stringify({ event: "nudge.sent", ...sent, contactId: contactId.data }));
  } catch (error) {
    if (error instanceof AppError && error.status < 500) return { error: error.message };
    throw error;
  }
  refresh(); // re-render the table with the new status
  return { error: null };
}
