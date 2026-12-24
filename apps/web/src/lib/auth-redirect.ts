/**
 * Validate and sanitize a post-login `returnTo` path to prevent open redirects.
 * Only permits same-origin relative paths starting with a single `/`, excluding `/login` and `/api`.
 */
export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  if (trimmed === "/login" || trimmed.startsWith("/login?") || trimmed.startsWith("/api/")) {
    return "/";
  }
  return trimmed;
}
