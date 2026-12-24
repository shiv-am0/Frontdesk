import { CircleCheckIcon, TicketIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { MessageCard } from "@/lib/chat/contracts";
import { ticketRef } from "@/lib/ticket-ref";
import { cn } from "@/lib/utils";

const CATEGORY_LABELS: Record<Extract<MessageCard, { kind: "ticket" }>["category"], string> = {
  login: "Login",
  payment: "Payment",
  recording: "Recording",
  other: "Other",
};

/**
 * What a bot reply created, as a small card inside the bubble: a sign-up or a
 * support ticket. Fades and zooms in (tw-animate-css) so the moment stands out.
 */
export function MessageCardView({ card }: { card: MessageCard }) {
  if (card.kind === "lead") {
    return (
      <CardShell tone="success" label={`Signed up for ${card.program}`}>
        <CircleCheckIcon className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium">Signed up · {card.program}</p>
          <p className="text-xs text-muted-foreground">Our admissions team will contact you soon</p>
        </div>
      </CardShell>
    );
  }

  const ref = ticketRef(card.ticketNumber);
  const resolved = card.status === "resolved";
  return (
    <CardShell tone={resolved ? "muted" : "info"} label={`Support ticket ${ref}, ${card.status}`}>
      <TicketIcon
        className={cn("size-5 shrink-0", resolved ? "text-muted-foreground" : "text-sky-600 dark:text-sky-400")}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          <span className="font-mono">{ref}</span> · {CATEGORY_LABELS[card.category]}
        </p>
        <p className="text-xs text-muted-foreground">
          {card.created ? "Support ticket raised" : `Added to ${ref}`}
        </p>
      </div>
      <span
        className={cn(
          "rounded-full px-2 py-0.5 text-[0.7rem] font-medium",
          resolved ? "bg-muted text-muted-foreground" : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
        )}
      >
        {resolved ? "Resolved" : "Open"}
      </span>
    </CardShell>
  );
}

function CardShell({
  tone,
  label,
  children,
}: {
  tone: "success" | "info" | "muted";
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        "mt-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm animate-in fade-in zoom-in-95 duration-300",
        tone === "success" && "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40",
        tone === "info" && "border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40",
        tone === "muted" && "bg-muted/60",
      )}
    >
      {children}
    </div>
  );
}
