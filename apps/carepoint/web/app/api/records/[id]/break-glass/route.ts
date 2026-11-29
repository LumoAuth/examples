// BFF proxy for audited break-glass emergency access.
// Relays RFC 9470 `WWW-Authenticate` step-up headers untouched on 401.
import { getCarepointConfig } from '@/lib/config';
import { getActiveAccessToken } from '@/lib/server-session';

type Context = { params: Promise<{ id: string }> };

function parseChallenge(header: string | null): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const match of header.matchAll(/(\w+)="([^"]*)"/g)) {
    result[match[1]] = match[2];
  }
  return result;
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  const cfg = getCarepointConfig();
  const { token, source } = await getActiveAccessToken();
  if (!token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const reqUrl = new URL(request.url);
  const zone = reqUrl.searchParams.get('network_zone') || 'hospital';
  const payload = await request.json().catch(() => ({}));

  const upstream = await fetch(
    `${cfg.recordsApiUrl}/api/records/${encodeURIComponent(id)}/break-glass?network_zone=${encodeURIComponent(zone)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Network-Zone': zone,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    },
  );

  const body = await upstream.json().catch(() => ({}));
  const wwwAuth = upstream.headers.get('www-authenticate');
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (wwwAuth) {
    headers.set('WWW-Authenticate', wwwAuth);
  }

  return Response.json(
    {
      ...body,
      challenge: parseChallenge(wwwAuth),
      wwwAuthenticate: wwwAuth,
      tokenSource: source,
      accessToken: token,
      apiStatus: upstream.status,
    },
    { status: upstream.status, headers },
  );
}
