/** Status for breaker accounting only; a forwarded SSE failure still has HTTP status 200. */
export function classifyResponsesFailureStatus(
  event: { type: string; status?: unknown; code?: unknown },
  error?: { status?: unknown; statusCode?: unknown; code?: unknown; type?: unknown } | null,
): number {
  for (const status of [event.status, error?.status, error?.statusCode]) {
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599) return status;
  }

  const code = error?.code ?? event.code;
  const type = error?.type;
  if (code === 'server_is_overloaded') return 503;
  if (type === 'rate_limit_error' || code === 'rate_limit_exceeded' || code === 'slow_down') return 429;
  if (type === 'authentication_error' || code === 'invalid_api_key') return 401;
  if (type === 'permission_error' || code === 'insufficient_permissions') return 403;
  if (type === 'server_error' || code === 'server_error' || code === 'internal_server_error') return 500;
  // An unknown failure is not evidence of a target outage.
  return 400;
}
