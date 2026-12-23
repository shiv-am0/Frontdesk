/**
 * Browser-side calls to the chat API. Turns every failure (network down,
 * 4xx, 5xx) into an ApiError with a message that is safe to show the user.
 */
import type {
  ApiErrorBody,
  ConversationDetail,
  ConversationSummary,
  SendMessageResult,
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
    });
  },
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
