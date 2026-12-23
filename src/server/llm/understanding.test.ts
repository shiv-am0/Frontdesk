import { describe, expect, it } from "vitest";

import { cleanReply } from "./steps";
import { parseUnderstanding, understandingJsonSchema } from "./understanding";

const valid = {
  intent: "lead_interest",
  program_slug: "product-management",
  program_text: "PM course",
  details: { full_name: null, email: null, phone: null, years_experience: null, current_position: null },
  issue: { summary: null, category: null, is_vague: false },
};

describe("parseUnderstanding", () => {
  it("accepts a valid answer", () => {
    expect(parseUnderstanding(JSON.stringify(valid))).toEqual(valid);
  });

  it("accepts JSON wrapped in a ```json fence", () => {
    expect(parseUnderstanding("```json\n" + JSON.stringify(valid) + "\n```")).toEqual(valid);
  });

  it.each([
    ["not JSON", "The person wants the PM course."],
    ["unknown intent", JSON.stringify({ ...valid, intent: "buy_now" })],
    ["missing field", JSON.stringify({ ...valid, details: undefined })],
    ["extra field", JSON.stringify({ ...valid, enrolled: true })],
    ["wrong type", JSON.stringify({ ...valid, details: { ...valid.details, years_experience: "three" } })],
  ])("rejects %s", (_label, raw) => {
    expect(parseUnderstanding(raw)).toBeNull();
  });
});

describe("understandingJsonSchema", () => {
  it("is strict-mode friendly: every field required, no extra fields, no $schema key", () => {
    const schema = understandingJsonSchema() as {
      required: string[];
      additionalProperties: boolean;
      properties: Record<string, { required?: string[]; additionalProperties?: boolean }>;
    };
    expect(schema).not.toHaveProperty("$schema");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required.sort()).toEqual(["details", "intent", "issue", "program_slug", "program_text"]);
    expect(schema.properties.details.additionalProperties).toBe(false);
    expect(schema.properties.details.required).toHaveLength(5);
  });
});

describe("cleanReply", () => {
  it("strips wrapping quotes and whitespace", () => {
    expect(cleanReply('  "Hi Riya! How can I help?"  ')).toBe("Hi Riya! How can I help?");
  });

  it("rejects empty or very long replies", () => {
    expect(cleanReply("   ")).toBeNull();
    expect(cleanReply("a".repeat(701))).toBeNull();
  });
});
