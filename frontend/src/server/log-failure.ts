import "server-only";

export function logFailure(action: string, error: unknown) {
  // Messages can include query parameters or resume text, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}
