// BFF proxy for reading a single patient record and writing clinical notes.
import { getCarepointConfig } from '@/lib/config';
import { getActiveAccessToken } from '@/lib/server-session';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  const cfg = getCarepointConfig();
  const { token, source } = await getActiveAccessToken();
  if (!token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const reqUrl = new URL(request.url);
  const zone = reqUrl.searchParams.get('network_zone') || 'hospital';

  try {
    const [meRes, recRes] = await Promise.all([
      fetch(`${cfg.recordsApiUrl}/api/me`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store',
      }),
      fetch(
        `${cfg.recordsApiUrl}/api/records/${encodeURIComponent(id)}?network_zone=${encodeURIComponent(zone)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Network-Zone': zone,
            Accept: 'application/json',
          },
          cache: 'no-store',
        },
      ),
    ]);

    const me = await meRes.json().catch(() => ({}));
    const body = await recRes.json().catch(() => ({}));

    return Response.json(
      {
        ...body,
        me,
        tokenSource: source,
        accessToken: token,
        apiStatus: recRes.status,
      },
      { status: recRes.status },
    );
  } catch (err) {
    return Response.json(
      {
        error: 'records_api_unreachable',
        error_description: err instanceof Error ? err.message : 'Records API unreachable',
      },
      { status: 502 },
    );
  }
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  const cfg = getCarepointConfig();
  const { token } = await getActiveAccessToken();
  if (!token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const reqUrl = new URL(request.url);
  const zone = reqUrl.searchParams.get('network_zone') || 'hospital';
  const payload = await request.json().catch(() => ({}));

  const upstream = await fetch(
    `${cfg.recordsApiUrl}/api/records/${encodeURIComponent(id)}/notes?network_zone=${encodeURIComponent(zone)}`,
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
  return Response.json({ ...body, accessToken: token, apiStatus: upstream.status }, { status: upstream.status });
}
