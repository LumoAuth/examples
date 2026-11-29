// BFF proxy for GET /api/me and GET /api/records against the FastAPI Records API.
import { getCarepointConfig } from '@/lib/config';
import { getActiveAccessToken } from '@/lib/server-session';

export async function GET(request: Request): Promise<Response> {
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
        `${cfg.recordsApiUrl}/api/records?network_zone=${encodeURIComponent(zone)}`,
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
    const records = await recRes.json().catch(() => ({}));

    return Response.json(
      {
        me,
        records,
        tokenSource: source,
        accessToken: token,
        apiStatuses: { me: meRes.status, records: recRes.status },
      },
      { status: recRes.ok ? 200 : recRes.status },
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
