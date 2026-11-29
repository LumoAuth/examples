// BFF proxy for initializing clinical ABAC attributes and toggling `user.on_shift`.
import { getCarepointConfig } from '@/lib/config';
import { getActiveAccessToken } from '@/lib/server-session';

export async function POST(request: Request): Promise<Response> {
  const cfg = getCarepointConfig();
  const { token } = await getActiveAccessToken();
  if (!token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: 'bootstrap' | 'shift';
    on_shift?: boolean;
    user_id?: string;
    care_team?: string;
    department?: string;
  };

  const targetPath =
    body.action === 'bootstrap' ? '/api/attributes/bootstrap' : '/api/attributes/shift';

  const upstream = await fetch(`${cfg.recordsApiUrl}${targetPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  });

  const data = await upstream.json().catch(() => ({}));
  return Response.json({ ...data, accessToken: token, apiStatus: upstream.status }, { status: upstream.status });
}
