/**
 * Decides how the bot answers one user message.
 *
 * Slice 2 placeholder: the bot echoes the message back so the whole chat loop
 * (UI -> API -> DB -> UI) can be tested before any LLM is involved.
 * Slice 3 replaces this with LLM extraction + business rules.
 */

export type BotTurn = {
  reply: string;
  decision: {
    intent: string | null;
    action: string;
    extracted: Record<string, unknown>;
  };
};

export function decideReply(text: string): BotTurn {
  return {
    reply: `You said: "${text}"`,
    decision: { intent: null, action: "echo", extracted: {} },
  };
}
