/** The error code an agent answers with when it needs the user to sign in first. */
export const AUTH_REQUIRED = -32000;

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error && "message" in error) return String(error.message);
  return String(error);
}
