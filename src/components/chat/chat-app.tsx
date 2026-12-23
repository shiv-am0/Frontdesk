"use client";

import { KeyRoundIcon, MessageCircleIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { chatApi, errorMessage } from "@/lib/chat/api-client";
import { useStoredKey } from "@/lib/chat/byok-store";
import type { ConversationSummary, LlmStatus } from "@/lib/chat/contracts";
import { cn } from "@/lib/utils";
import { ChatPanel } from "./chat-panel";
import { ConversationList } from "./conversation-list";
import { LlmSettingsDialog } from "./llm-settings-dialog";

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

  const storedKey = useStoredKey();
  const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    chatApi.llmStatus().then(setLlmStatus, () => setLlmStatus(null));
  }, []);
  // Only warn once we know the server has no key either (avoids a flash on load).
  const needsKey = llmStatus !== null && !llmStatus.serverKeyConfigured && !storedKey;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-muted/40">
      {needsKey && (
        <div role="status" className="flex shrink-0 items-center justify-center gap-3 border-b bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <span>Add your OpenRouter API key so the bot can reply.</span>
          <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>
            <KeyRoundIcon />
            Add key
          </Button>
        </div>
      )}
      <LlmSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} status={llmStatus} />
      <div className="flex min-h-0 flex-1">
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
            onOpenSettings={() => setSettingsOpen(true)}
            needsKey={needsKey}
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
    </div>
  );
}
