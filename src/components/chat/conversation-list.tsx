"use client";

import { KeyRoundIcon, LayoutListIcon } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import type { ConversationSummary } from "@/lib/chat/contracts";
import { cn } from "@/lib/utils";
import { ContactAvatar } from "./contact-avatar";
import { contactTitle, formatTimestamp } from "./format";
import { NewChatDialog } from "./new-chat-dialog";

type Props = {
  conversations: ConversationSummary[] | null; // null = still loading
  activeId?: string;
  error: string | null;
  onRetry: () => void;
  onOpenSettings: () => void;
  /** Shows a warning dot on the key button when the bot has no key to use. */
  needsKey: boolean;
};

/** Left sidebar: app title, "New chat", and recent conversations. */
export function ConversationList({ conversations, activeId, error, onRetry, onOpenSettings, needsKey }: Props) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        <h1 className="text-base font-semibold">Frontdesk</h1>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Admin: leads, tickets, nudges and usage"
            title="Admin: leads, tickets, nudges and usage"
            nativeButton={false}
            render={<Link href="/admin/leads" />}
          >
            <LayoutListIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative"
            aria-label={needsKey ? "API key settings (no key set)" : "API key settings"}
            onClick={onOpenSettings}
          >
            <KeyRoundIcon />
            {needsKey && <span className="absolute top-1 right-1 size-2 rounded-full bg-destructive" aria-hidden />}
          </Button>
          <NewChatDialog />
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        {error ? (
          <div className="space-y-2 p-4 text-sm">
            <p className="text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : conversations === null ? (
          <ListSkeleton />
        ) : conversations.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            No chats yet. Use <span className="font-medium">New chat</span> to start one.
          </p>
        ) : (
          <ul className="py-1">
            {conversations.map((conversation) => (
              <li key={conversation.id}>
                <ConversationRow conversation={conversation} active={conversation.id === activeId} />
              </li>
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  );
}

function ConversationRow({
  conversation,
  active,
}: {
  conversation: ConversationSummary;
  active: boolean;
}) {
  const { contact, lastMessage } = conversation;
  return (
    <Link
      href={`/chat/${conversation.id}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted",
        active && "bg-muted",
      )}
    >
      <ContactAvatar contact={contact} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{contactTitle(contact)}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatTimestamp(conversation.updatedAt)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="truncate text-xs text-muted-foreground">
            {lastMessage
              ? `${lastMessage.role === "bot" ? "Bot: " : ""}${lastMessage.content}`
              : "No messages yet"}
          </span>
          {contact.enrollment ? (
            <Badge variant="secondary" className="shrink-0">
              Learner
            </Badge>
          ) : (
            contact.leadPrograms.length > 0 && (
              <Badge variant="outline" className="shrink-0">
                Signed up
              </Badge>
            )
          )}
        </div>
      </div>
    </Link>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-1 py-1" aria-label="Loading chats">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
