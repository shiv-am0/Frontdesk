/**
 * Small helpers shared by all route handlers: body validation, a consistent
 * error shape ({ error: { code, message } }), and request IDs for debugging.
 */
import type { z } from "zod";

import type { ApiErrorBody } from "@/lib/chat/contracts";
import { AppError, ValidationError } from "./errors";

export function errorResponse(status: number, code: string, message: string): Response {
  const body: ApiErrorBody = { error: { code, message } };
  return Response.json(body, { status });
}

/** Reads the JSON body and validates it. Throws ValidationError with a readable message. */
export async function parseJsonBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".");
    throw new ValidationError(field ? `${field}: ${issue.message}` : (issue?.message ?? "Invalid request"));
  }
  return result.data;
}

/**
 * Runs a route handler body. Expected errors (AppError) become their HTTP
 * status; anything else is logged and becomes a generic 500, so internals never
 * leak to the client. Every response carries an x-request-id header that also
 * appears in the server log.
 */
export async function handleRoute(
  route: string,
  run: (requestId: string) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await run(requestId);
  } catch (error) {
    if (error instanceof AppError) {
      response = errorResponse(error.status, error.code, error.message);
    } else {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ event: "api.unhandled_error", route, requestId, message }));
      response = errorResponse(500, "internal_error", "Something went wrong. Please try again.");
    }
  }
  response.headers.set("x-request-id", requestId);
  return response;
}
