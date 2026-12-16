/**
 * Refuses a state-changing request that another site sent. The session cookie is
 * `SameSite=Lax`, and this check also covers a page on another port or subdomain
 * of the same site. Returns the refusal, or null when the request may continue.
 */
export function refuseCrossOrigin(request: Request): Response | null {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin && URL.canParse(origin) && new URL(origin).host === host) return null;
  return Response.json(
    { error: 'cross_origin_request', error_description: 'Send this request from a Coretable page.' },
    { status: 403 },
  );
}
