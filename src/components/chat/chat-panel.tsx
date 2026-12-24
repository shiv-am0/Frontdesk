"use client";

import { ArrowLeftIcon, BugIcon, SendHorizontalIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import type { DecisionTrace } from "@/lib/admin/contracts";
import { ApiError, chatApi, errorMessage } from "@/lib/chat/api-client";
import { MAX_MESSAGE_LENGTH, type ConversationDetail } from "@/lib/chat/contracts";
import { ContactAvatar } from "./contact-avatar";
import { formatCost, totalCost } from "./decision-format";
import { DecisionTraceView, showDecisionsSetting } from "./decision-trace";
import { contactTitle, formatPhone } from "./format";
import { MessageBubble, TypingIndicator, type LocalMessage } from "./message-bubble";

type Props = {
  conversationId: string;
  /** Called after a message is saved, so the sidebar preview can refresh. */
  onActivity: () => void;
};

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string; notFound: boolean }
  | { kind: "ready"; conversation: ConversationDetail };

export function ChatPanel({ conversationId, onActivity }: Props) {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Debug view: why the bot sent each reply. Loaded only while switched on.
  const showDecisions = showDecisionsSetting.useValue() === "1";
  const [traces, setTraces] = useState<DecisionTrace[] | null>(null);
  const [tracesError, setTracesError] = useState<string | null>(null);
  const loadTraces = useCallback(() => {
    chatApi.listDecisions(conversationId).then(
      (list) => {
        setTraces(list);
        setTracesError(null);
      },
      (error: unknown) => setTracesError(errorMessage(error)),
    );
  }, [conversationId]);
  useEffect(() => {
    if (showDecisions) loadTraces();
  }, [showDecisions, loadTraces]);
  const traceByReply = new Map((traces ?? []).map((trace) => [trace.replyMessageId, trace]));

  useEffect(() => {
    let cancelled = false; // ignore a slow response for a chat we've already left
    chatApi.getConversation(conversationId).then(
      (conversation) => {
        if (cancelled) return;
        setLoad({ kind: "ready", conversation });
        setMessages(conversation.messages);
      },
      (error: unknown) => {
        if (cancelled) return;
        const notFound = error instanceof ApiError && error.status === 404;
        setLoad({ kind: "error", message: errorMessage(error), notFound });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // Keep the newest message in view, like any chat app.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
    // A decision trace loads just after its reply; keep it in view too.
  }, [messages.length, sending, traces?.length]);

  /** Sends (or re-sends) one message. One message is in flight at a time. */
  async function deliver(message: LocalMessage) {
    setSending(true);
    setMessages((current) =>
      current.map((m) => (m.id === message.id ? { ...m, status: "sending" } : m)),
    );
    try {
      const result = await chatApi.sendMessage(conversationId, {
        // Same id on retry: the server returns the original reply instead of answering twice.
        clientMessageId: message.clientMessageId!,
        text: message.content,
      });
      // Replace the local copy with the saved messages, appended in the order the server processed them.
      setMessages((current) => [
        ...current.filter((m) => m.id !== message.id),
        result.userMessage,
        result.botMessage,
      ]);
      onActivity();
      if (showDecisions) loadTraces();
    } catch {
      setMessages((current) =>
        current.map((m) => (m.id === message.id ? { ...m, status: "failed" } : m)),
      );
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    const clientMessageId = crypto.randomUUID();
    const message: LocalMessage = {
      id: `local-${clientMessageId}`,
      clientMessageId,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
      status: "sending",
    };
    setDraft("");
    setMessages((current) => [...current, message]);
    void deliver(message);
  }

  if (load.kind === "loading") return <PanelSkeleton />;

  if (load.kind === "error") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">
          {load.notFound ? "This chat doesn't exist or was removed." : load.message}
        </p>
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/" />}>
          Back to chats
        </Button>
      </div>
    );
  }

  const { contact } = load.conversation;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
        <Button
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          aria-label="Back to chats"
          nativeButton={false}
          render={<Link href="/" />}
        >
          <ArrowLeftIcon />
        </Button>
        <ContactAvatar contact={contact} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{contactTitle(contact)}</p>
          {contact.fullName && (
            <p className="truncate text-xs text-muted-foreground">{formatPhone(contact.phone)}</p>
          )}
        </div>
        {contact.enrollment ? (
          <>
            <Badge variant="secondary" className="hidden max-w-[45%] truncate sm:inline-flex">
              Enrolled · {contact.enrollment.program} · {contact.enrollment.cohort}
            </Badge>
            {/* Narrow screens: the full label would squeeze the name. */}
            <Badge variant="secondary" className="sm:hidden">
              Learner
            </Badge>
          </>
        ) : (
          <Badge variant="outline">Visitor</Badge>
        )}
        <Button
          variant={showDecisions ? "secondary" : "ghost"}
          size="icon-sm"
          aria-label={showDecisions ? "Hide bot decisions" : "Show bot decisions"}
          aria-pressed={showDecisions}
          title="Show why the bot replied the way it did"
          onClick={() => showDecisionsSetting.set(showDecisions ? null : "1")}
        >
          <BugIcon />
        </Button>
      </header>

      {showDecisions && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-muted/60 px-4 py-1.5 text-xs text-muted-foreground">
          <span>Showing why the bot sent each reply. Click a line for details.</span>
          {tracesError ? (
            <span className="text-destructive">{tracesError}</span>
          ) : (
            <span>LLM cost for this chat: {traces ? formatCost(totalCost(traces) ?? 0) : "…"}</span>
          )}
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex max-w-3xl flex-col gap-2 p-4" aria-live="polite">
          {messages.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Say hi to start the conversation.
            </p>
          )}
          {messages.map((message) => {
            const trace = showDecisions && message.role === "bot" ? traceByReply.get(message.id) : undefined;
            return (
              <Fragment key={message.id}>
                <MessageBubble
                  message={message}
                  onRetry={sending ? undefined : () => void deliver(message)}
                />
                {trace && <DecisionTraceView trace={trace} />}
              </Fragment>
            );
          })}
          {sending && <TypingIndicator />}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      <form onSubmit={handleSubmit} className="flex shrink-0 gap-2 border-t bg-background p-3">
        <Input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Type a message"
          aria-label="Message"
          maxLength={MAX_MESSAGE_LENGTH}
          autoComplete="off"
          autoFocus
        />
        <Button type="submit" size="icon" aria-label="Send" disabled={sending || !draft.trim()}>
          <SendHorizontalIcon />
        </Button>
      </form>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="flex flex-1 flex-col" aria-label="Loading chat">
      <div className="flex h-14 items-center gap-3 border-b px-4">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 w-40" />
      </div>
      <div className="flex-1 space-y-3 p-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="ml-auto h-10 w-1/3" />
        <Skeleton className="h-10 w-2/5" />
      </div>
    </div>
  );
}
