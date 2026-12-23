"use client";

import { CheckCircle2Icon, ExternalLinkIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { chatApi, errorMessage } from "@/lib/chat/api-client";
import { maskKey, setStoredKey, useStoredKey } from "@/lib/chat/byok-store";
import type { KeyCheckResult, LlmStatus } from "@/lib/chat/contracts";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: LlmStatus | null;
};

type Feedback =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "saved"; result: Extract<KeyCheckResult, { valid: true }> }
  | { kind: "rejected" }
  | { kind: "unreachable" }
  | { kind: "error"; message: string };

/** BYOK: enter your own OpenRouter key. It stays in this browser only. */
export function LlmSettingsDialog({ open, onOpenChange, status }: Props) {
  const storedKey = useStoredKey();
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState<Feedback>({ kind: "idle" });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = draft.trim();
    if (!key) return;
    setFeedback({ kind: "checking" });
    try {
      const result = await chatApi.checkKey(key);
      if (result.valid) {
        setStoredKey(key);
        setDraft("");
        setFeedback({ kind: "saved", result });
      } else {
        setFeedback({ kind: result.reason === "unreachable" ? "unreachable" : "rejected" });
      }
    } catch (error) {
      setFeedback({ kind: "error", message: errorMessage(error) });
    }
  }

  function saveWithoutCheck() {
    setStoredKey(draft.trim());
    setDraft("");
    setFeedback({ kind: "idle" });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setFeedback({ kind: "idle" });
      }}
    >
      <DialogContent>
        <form onSubmit={handleSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>OpenRouter API key</DialogTitle>
            <DialogDescription>
              Frontdesk uses OpenRouter to understand and answer messages. Your key is kept only in
              this browser and sent with each message. The server never saves it.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border bg-muted/50 p-3 text-sm">
            <KeyStatusLine storedKey={storedKey} status={status} />
            {status && <p className="mt-1 text-xs text-muted-foreground">Model: {status.model}</p>}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="openrouter-key">{storedKey ? "Replace key" : "Your key"}</Label>
            <Input
              id="openrouter-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="sk-or-v1-…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={feedback.kind === "checking"}
            />
            <FeedbackLine feedback={feedback} onSaveAnyway={saveWithoutCheck} />
            <a
              href="https://openrouter.ai/keys"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
            >
              Get a key on openrouter.ai <ExternalLinkIcon className="size-3" aria-hidden />
            </a>
          </div>

          <DialogFooter>
            {storedKey && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStoredKey(null);
                  setFeedback({ kind: "idle" });
                }}
              >
                Remove my key
              </Button>
            )}
            <Button type="submit" disabled={!draft.trim() || feedback.kind === "checking"}>
              {feedback.kind === "checking" ? "Checking…" : "Check & save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function KeyStatusLine({ storedKey, status }: { storedKey: string | null; status: LlmStatus | null }) {
  if (storedKey) return <p>Using your key: <code className="text-xs">{maskKey(storedKey)}</code></p>;
  if (status?.serverKeyConfigured) return <p>Using the server&apos;s key. Add your own to use your account.</p>;
  return <p className="text-destructive">No key set. The bot can&apos;t reply until you add one.</p>;
}

function FeedbackLine({ feedback, onSaveAnyway }: { feedback: Feedback; onSaveAnyway: () => void }) {
  switch (feedback.kind) {
    case "saved": {
      const { isFreeTier, freeRequestsLeftToday } = feedback.result;
      return (
        <p role="status" className="flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2Icon className="size-4" aria-hidden />
          Key works and is saved
          {isFreeTier ? " (free tier" : ""}
          {isFreeTier && freeRequestsLeftToday !== null ? `, ${freeRequestsLeftToday} free requests left today)` : isFreeTier ? ")" : ""}.
        </p>
      );
    }
    case "rejected":
      return <p role="alert" className="text-sm text-destructive">OpenRouter rejected this key. Check that you copied all of it.</p>;
    case "unreachable":
      return (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t reach OpenRouter to check the key.{" "}
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onSaveAnyway}>
            Save without checking
          </Button>
        </p>
      );
    case "error":
      return <p role="alert" className="text-sm text-destructive">{feedback.message}</p>;
    default:
      return null;
  }
}
