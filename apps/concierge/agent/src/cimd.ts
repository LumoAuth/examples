/**
 * Client ID Metadata Document (CIMD) + Dynamic Client Registration (RFC 7591)
 * helpers for Concierge's MCP client identity.
 *
 * When CONCIERGE_CIMD_CLIENT_ID is set to a public https:// URL pointing to
 * this server's `/oauth/client-metadata.json`, LumoAuth fetches and validates
 * the document directly at authorization time — no manual registration step.
 */
import { ClientAssertionSigner } from '@lumoauth/agent';

export interface CimdMetadataDocument {
  client_id: string;
  client_name: string;
  client_uri: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  scope: string;
  token_endpoint_auth_method: 'none' | 'private_key_jwt';
  jwks?: ReturnType<ClientAssertionSigner['jwks']['keys']['slice']> extends unknown
    ? ClientAssertionSigner['jwks']
    : never;
}

export function buildCimdDocument(options: {
  clientId: string;
  appUrl: string;
  privateKeyPem?: string;
}): CimdMetadataDocument {
  const origin = (() => {
    try {
      return new URL(options.clientId).origin;
    } catch {
      return options.appUrl;
    }
  })();

  const signer = options.privateKeyPem
    ? ClientAssertionSigner.fromPem(options.privateKeyPem, { keyId: 'concierge-cimd-1' })
    : null;

  return {
    client_id: options.clientId,
    client_name: 'Concierge Travel Assistant (Northwind Labs)',
    client_uri: origin,
    redirect_uris: ['http://127.0.0.1/callback', `${options.appUrl.replace(/\/+$/, '')}/api/auth/callback`],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'openid profile email calendar:read calendar:write travel:search travel:book',
    ...(signer
      ? { token_endpoint_auth_method: 'private_key_jwt' as const, jwks: signer.jwks }
      : { token_endpoint_auth_method: 'none' as const }),
  };
}

export interface DcrResult {
  ok: boolean;
  status: number;
  clientId?: string;
  registrationClientUri?: string;
  grantTypes?: string[];
  error?: string;
}

/**
 * Fallback for environments that use Dynamic Client Registration (RFC 7591)
 * with an organization initial access token instead of CIMD.
 */
export async function registerDynamicMcpClient(options: {
  lumoauthUrl: string;
  orgId: string;
  initialAccessToken: string;
  redirectUri: string;
}): Promise<DcrResult> {
  const endpoint = `${options.lumoauthUrl.replace(/\/+$/, '')}/orgs/${options.orgId}/api/v1/connect/register`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.initialAccessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      client_name: 'Concierge MCP Client (DCR)',
      application_type: 'web',
      redirect_uris: [options.redirectUri],
      scope: 'openid profile email calendar:read travel:search',
    }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: String(body.error_description || body.error || `HTTP ${response.status}`),
    };
  }
  return {
    ok: true,
    status: response.status,
    clientId: typeof body.client_id === 'string' ? body.client_id : undefined,
    registrationClientUri:
      typeof body.registration_client_uri === 'string' ? body.registration_client_uri : undefined,
    grantTypes: Array.isArray(body.grant_types) ? body.grant_types.map(String) : undefined,
  };
}
