"use client";

import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { chatApi, errorMessage } from "@/lib/chat/api-client";

/** "New chat": asks for a phone number, like opening a WhatsApp chat with someone. */
export function NewChatDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const conversation = await chatApi.startConversation(phone);
      // Stay "pending" (form disabled) until the chat page replaces this one.
      // Otherwise keystrokes typed while it loads land in the phone field and
      // Enter submits them as a second, invalid phone number.
      router.push(`/chat/${conversation.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon />
        New chat
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Start a new chat</DialogTitle>
            <DialogDescription>
              Enter the phone number of the person chatting. Like WhatsApp, the bot recognises
              people by their number.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="new-chat-phone">Phone number</Label>
            <Input
              id="new-chat-phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              autoFocus
              placeholder="+91 98000 00001"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              disabled={pending}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "new-chat-phone-error" : "new-chat-phone-hint"}
            />
            {error ? (
              <p id="new-chat-phone-error" role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : (
              <p id="new-chat-phone-hint" className="text-xs text-muted-foreground">
                Test numbers: +919800000001 (enrolled learner), +919800000004 (past visitor). Any
                other number starts as a new visitor.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button type="submit" disabled={pending || phone.trim() === ""}>
              {pending ? "Starting…" : "Start chat"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
