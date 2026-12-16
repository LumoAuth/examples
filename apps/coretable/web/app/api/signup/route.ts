// Proxies Coretable's self-service company sign-up form to the Express API,
// which creates the customer organization and invites its first administrator.

import { getPublicConfig } from '@/lib/config';
import { refuseCrossOrigin } from '@/lib/same-origin';

export async function POST(request: Request): Promise<Response> {
  const refused = refuseCrossOrigin(request);
  if (refused) return refused;

  const cfg = getPublicConfig();
  const payload = await request.json().catch(() => ({}));

  try {
    const response = await fetch(`${cfg.apiUrl}/api/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    return Response.json(data, { status: response.status });
  } catch (err) {
    return Response.json(
      {
        error: 'api_unreachable',
        error_description: `Could not reach Coretable API at ${cfg.apiUrl}: ${err instanceof Error ? err.message : String(err)}`,
      },
      { status: 502 },
    );
  }
}
