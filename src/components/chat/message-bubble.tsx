import { AlertCircleIcon, ClockIcon, MegaphoneIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ChatMessage } from "@/lib/chat/contracts";
import { cn } from "@/lib/utils";
import { formatTimestamp } from "./format";
import { MessageCardView } from "./message-card";

/** A message as the browser sees it: saved, or still on its way. */
export type LocalMessage = ChatMessage & {
  status?: "sending" | "failed";
  clientMessageId?: string;
};

export function MessageBubble({
  message,
  onRetry,
}: {
  message: LocalMessage;
  onRetry?: () => void;
}) {
  const fromUser = message.role === "user";
  return (
    <div className={cn("flex", fromUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-xs",
          fromUser
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm border bg-background",
          message.status === "failed" && "opacity-70",
        )}
      >
        {message.nudge && (
          <p
            className="mb-1 flex items-center gap-1 text-[0.7rem] font-medium text-muted-foreground"
            title="Sent by an admin from the Nudges page, not a reply to a message"
          >
            <MegaphoneIcon className="size-3" aria-hidden />
            Nudge
          </p>
        )}
        <p className="break-words whitespace-pre-wrap">{message.content}</p>
        {message.card && <MessageCardView card={message.card} />}
        <div
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[0.7rem]",
            fromUser ? "text-primary-foreground/70" : "text-muted-foreground",
          )}
        >
          {message.status === "sending" ? (
            <>
              <ClockIcon className="size-3" aria-hidden />
              <span>Sending…</span>
            </>
          ) : message.status === "failed" ? (
            <span>Not sent</span>
          ) : (
            <time dateTime={message.createdAt}>{formatTimestamp(message.createdAt)}</time>
          )}
        </div>
      </div>
      {message.status === "failed" && onRetry && (
        <Button
          variant="ghost"
          size="sm"
          className="ml-1 self-center text-destructive"
          onClick={onRetry}
        >
          <AlertCircleIcon />
          Retry
        </Button>
      )}
    </div>
  );
}

/** Shown while waiting for the bot's reply. */
export function TypingIndicator() {
  return (
    <div className="flex justify-start" aria-live="polite">
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm border bg-background px-3 py-3">
        <span className="sr-only">Bot is typing</span>
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="size-1.5 animate-bounce rounded-full bg-muted-foreground"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
    </div>
  );
}
