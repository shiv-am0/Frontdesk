"use client";

import { MegaphoneIcon } from "lucide-react";
import { useActionState } from "react";

import { sendNudgeAction, type NudgeActionState } from "@/app/admin/nudges/actions";
import { Button } from "@/components/ui/button";

const INITIAL: NudgeActionState = { error: null };

/** "Send nudge" for one contact. Shows why it was refused, if it was. */
export function SendNudgeButton({ contactId }: { contactId: string }) {
  // pending is true while the Server Action runs; state is what it returned last.
  const [state, action, pending] = useActionState(sendNudgeAction, INITIAL);
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="contactId" value={contactId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        <MegaphoneIcon />
        {pending ? "Sending…" : "Send nudge"}
      </Button>
      {state.error && (
        <p role="alert" className="max-w-56 text-xs whitespace-normal text-destructive">
          {state.error}
        </p>
      )}
    </form>
  );
}
