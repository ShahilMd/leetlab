import { isApiError } from "@leetlab/sdk";

/** Human-readable message for any thrown value, preferring the server envelope. */
export function errorMessage(
  error: unknown,
  fallback = "Something went wrong. Try again.",
): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
