import { Suspense } from "react";

import { ChatApp } from "@/components/chat/chat-app";

/**
 * With Cache Components, a dynamic URL segment is only known at request time,
 * so reading `params` must happen inside <Suspense> (see Next.js docs:
 * dynamic-routes.md, "With Cache Components").
 */
export default function ChatPage({ params }: PageProps<"/chat/[conversationId]">) {
  return (
    <Suspense fallback={<div className="h-dvh bg-muted/40" />}>
      {params.then(({ conversationId }) => (
        <ChatApp conversationId={conversationId} />
      ))}
    </Suspense>
  );
}
