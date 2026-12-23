import type { HistoryItem } from "@/server/chat/turn-context";

/** Earlier messages as plain lines. Long messages are cut so one paste can't flood the prompt. */
export function formatTranscript(history: HistoryItem[], maxCharsPerMessage = 500): string {
  if (history.length === 0) return "(no earlier messages)";
  return history
    .map((m) => {
      const text = m.content.length > maxCharsPerMessage ? `${m.content.slice(0, maxCharsPerMessage)}…` : m.content;
      return `${m.role === "bot" ? "Bot" : "Person"}: ${text}`;
    })
    .join("\n");
}
