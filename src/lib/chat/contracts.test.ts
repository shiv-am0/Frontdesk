import { describe, expect, it } from "vitest";

import { MAX_MESSAGE_LENGTH, sendMessageRequest, startConversationRequest } from "./contracts";

const clientMessageId = "0b6f3a52-7c1e-4b8e-9a51-2f0d6c1e9b77";

describe("sendMessageRequest", () => {
  it("trims the text", () => {
    expect(sendMessageRequest.parse({ clientMessageId, text: "  hi  " }).text).toBe("hi");
  });

  it.each([
    ["blank text", { clientMessageId, text: "   " }],
    ["text too long", { clientMessageId, text: "a".repeat(MAX_MESSAGE_LENGTH + 1) }],
    ["missing clientMessageId", { text: "hi" }],
    ["clientMessageId not a uuid", { clientMessageId: "123", text: "hi" }],
  ])("rejects %s", (_label, body) => {
    expect(sendMessageRequest.safeParse(body).success).toBe(false);
  });
});

describe("startConversationRequest", () => {
  it("rejects an empty phone", () => {
    expect(startConversationRequest.safeParse({ phone: "  " }).success).toBe(false);
  });
});
