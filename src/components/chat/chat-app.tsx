"use client";

import { MessageCircleIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { chatApi, errorMessage } from "@/lib/chat/api-client";
import type { ConversationSummary } from "@/lib/chat/contracts";
import { cn } from "@/lib/utils";
import { ChatPanel } from "./chat-panel";
import { ConversationList } from "./conversation-list";

/**
 * WhatsApp-web style layout: conversation list on the left, open chat on the
 * right. On small screens only one of the two is shown at a time.
 */
export function ChatApp({ conversationId }: { conversationId?: string }) {
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const refreshList = useCallback(() => {
    chatApi.listConversations().then(
      (list) => {
        setConversations(list);
        setListError(null);
      },
      (error: unknown) => setListError(errorMessage(error)),
    );
  }, []);

  useEffect(refreshList, [refreshList]);

  return (
    <div className="flex h-dvh overflow-hidden bg-muted/40">
      <aside
        className={cn(
          "w-full flex-col border-r bg-background md:flex md:w-80",
          conversationId ? "hidden" : "flex",
        )}
      >
        <ConversationList
          conversations={conversations}
          activeId={conversationId}
          error={listError}
          onRetry={refreshList}
        />
      </aside>

      <main className={cn("min-w-0 flex-1 flex-col md:flex", conversationId ? "flex" : "hidden")}>
        {conversationId ? (
          <ChatPanel key={conversationId} conversationId={conversationId} onActivity={refreshList} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
            <MessageCircleIcon className="size-10" aria-hidden />
            <p className="text-sm">Pick a chat on the left, or start a new one.</p>
          </div>
        )}
      </main>
    </div>
  );
}
