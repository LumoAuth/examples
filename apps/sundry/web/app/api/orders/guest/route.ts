import { ordersApiUrl } from '@/lib/lumo';
import { refuseCrossOrigin } from '@/lib/same-origin';

export async function POST(request: Request) {
  const refusal = refuseCrossOrigin(request);
  if (refusal) return refusal;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  try {
    const res = await fetch(`${ordersApiUrl()}/orders/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({ error: 'invalid_upstream_response' }));
    return Response.json(data, { status: res.status });
  } catch (error) {
    return Response.json(
      {
        error: 'orders_api_unreachable',
        message: `Orders API at ${ordersApiUrl()} is unreachable (${error instanceof Error ? error.message : 'network error'}).`,
      },
      { status: 502 },
    );
  }
}
