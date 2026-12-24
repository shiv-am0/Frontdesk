/**
 * Browser-side calls to the chat API. Turns every failure (network down,
 * 4xx, 5xx) into an ApiError with a message that is safe to show the user.
 */
import type { DecisionTrace } from "@/lib/admin/contracts";
import { getStoredKey } from "./byok-store";
import {
  OPENROUTER_KEY_HEADER,
  type ApiErrorBody,
  type ConversationDetail,
  type ConversationSummary,
  type KeyCheckResult,
  type LlmStatus,
  type SendMessageResult,
} from "./contracts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError(0, "network_error", "Can't reach the server. Check your connection and try again.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ApiErrorBody | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "http_error",
      error?.message ?? `Request failed (${response.status})`,
    );
  }
  return body as T;
}

export const chatApi = {
  async listConversations(): Promise<ConversationSummary[]> {
    const data = await request<{ conversations: ConversationSummary[] }>("/api/conversations");
    return data.conversations;
  },

  async startConversation(phone: string): Promise<ConversationDetail> {
    const data = await request<{ conversation: ConversationDetail }>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({ phone }),
    });
    return data.conversation;
  },

  async getConversation(id: string): Promise<ConversationDetail> {
    const data = await request<{ conversation: ConversationDetail }>(
      `/api/conversations/${encodeURIComponent(id)}`,
    );
    return data.conversation;
  },

  sendMessage(
    id: string,
    input: { clientMessageId: string; text: string },
  ): Promise<SendMessageResult> {
    return request<SendMessageResult>(`/api/conversations/${encodeURIComponent(id)}/messages`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: keyHeader(getStoredKey()),
    });
  },

  async listDecisions(id: string): Promise<DecisionTrace[]> {
    const data = await request<{ decisions: DecisionTrace[] }>(
      `/api/conversations/${encodeURIComponent(id)}/decisions`,
    );
    return data.decisions;
  },

  llmStatus(): Promise<LlmStatus> {
    return request<LlmStatus>("/api/llm/status");
  },

  checkKey(key: string): Promise<KeyCheckResult> {
    return request<KeyCheckResult>("/api/llm/check-key", { method: "POST", headers: keyHeader(key) });
  },
};

/** The visitor's own key travels only in this header (BYOK). */
function keyHeader(key: string | null): Record<string, string> {
  return key ? { [OPENROUTER_KEY_HEADER]: key } : {};
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
