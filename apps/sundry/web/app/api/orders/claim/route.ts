import { auth } from '@lumoauth/nextjs/server';
import { ordersApiUrl } from '@/lib/lumo';

export async function POST(request: Request) {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  let body: { orderId?: string; guestClaimToken?: string };
  try {
    body = (await request.json()) as { orderId?: string; guestClaimToken?: string };
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
  if (!orderId || !/^[A-Z0-9_-]{3,40}$/i.test(orderId)) {
    return Response.json({ error: 'invalid_order_id' }, { status: 400 });
  }

  try {
    const res = await fetch(`${ordersApiUrl()}/orders/${encodeURIComponent(orderId)}/claim`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ guestClaimToken: body.guestClaimToken ?? '' }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({ error: 'invalid_upstream_response' }));
    return Response.json({ ...data, token }, { status: res.status });
  } catch (error) {
    return Response.json(
      {
        error: 'orders_api_unreachable',
        message: error instanceof Error ? error.message : 'Orders API unreachable',
      },
      { status: 502 },
    );
  }
}
