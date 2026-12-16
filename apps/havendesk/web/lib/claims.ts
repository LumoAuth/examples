/**
 * Reads the claims of an access token for the "How this works" panel. The page
 * gets the claims only. The token stays on the server.
 */
import 'server-only';

export interface DecodedToken {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

const SHOWN = ['iss', 'sub', 'act', 'aud', 'scope', 'client_id', 'iat', 'exp'];

export function decodeClaims(token: string | null): DecodedToken | undefined {
  const parts = token?.split('.') ?? [];
  if (parts.length !== 3) return undefined;
  try {
    const [header, payload] = parts
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>);
    return {
      header,
      payload: Object.fromEntries(SHOWN.filter((name) => name in payload).map((name) => [name, payload[name]])),
    };
  } catch {
    return undefined;
  }
}
