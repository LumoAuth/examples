export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

function decodeBase64Url(segment: string): Record<string, unknown> {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const json =
    typeof Buffer !== 'undefined'
      ? Buffer.from(padded, 'base64').toString('utf8')
      : atob(padded);
  return JSON.parse(json) as Record<string, unknown>;
}

/**
 * Decodes the JOSE header and payload claims of a JWT for display in the
 * "How this works" panel. Never validates signatures (verification happens on
 * the Express API via `@lumoauth/agent` `verifyAccessToken`).
 */
export function decodeJwt(token: string | null | undefined): DecodedJwt | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return {
      header: decodeBase64Url(parts[0]),
      payload: decodeBase64Url(parts[1]),
    };
  } catch {
    return null;
  }
}
