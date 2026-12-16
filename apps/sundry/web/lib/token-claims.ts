import 'server-only';

export interface TokenClaims {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

/**
 * Reads the header and the claims of the access token for the "How this works" panel.
 * The page gets only this readable part and never the token. This is not a check of
 * the token: the Orders API does that.
 */
export function readTokenClaims(token: string): TokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [header, payload] = parts
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')));
    return { header, payload };
  } catch {
    return null;
  }
}
