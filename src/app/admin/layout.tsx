import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";

import { AdminNav } from "@/components/admin/admin-nav";
import { Button } from "@/components/ui/button";

/**
 * Admin pages for the demo: leads, tickets (with "Mark resolved"), nudges and LLM usage.
 * No sign-in on purpose, so reviewers can see what the bot saved and try the
 * nudge flow (see docs/decisions.md); a real deployment would protect these routes.
 */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="min-h-dvh bg-muted/40">
      <header className="flex h-14 items-center gap-3 border-b bg-background px-4">
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/" />}>
          <ArrowLeftIcon />
          Chats
        </Button>
        <h1 className="text-base font-semibold">Frontdesk admin</h1>
        <AdminNav />
        <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">Demo admin, no sign-in</span>
      </header>
      <main className="mx-auto max-w-6xl p-4">
        <div className="rounded-lg border bg-background p-4">{children}</div>
      </main>
    </div>
  );
}
