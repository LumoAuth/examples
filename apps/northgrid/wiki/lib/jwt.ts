import type { DecodedJwt } from '@/lib/types';

/**
 * Decodes JWT header and payload segments for display in "How this works".
 * Never exposes the raw token string or signature to the browser.
 */
export function decodeJwt(token: string | null | undefined): DecodedJwt | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parse = (segment: string): Record<string, unknown> => {
      const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
    };
    return { header: parse(parts[0]), payload: parse(parts[1]) };
  } catch {
    return null;
  }
}
