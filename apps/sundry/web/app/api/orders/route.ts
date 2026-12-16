import { auth } from '@lumoauth/nextjs/server';
import { ordersApiUrl } from '@/lib/lumo';
import { readTokenClaims } from '@/lib/token-claims';

export async function GET() {
  const session = await auth();
  const token = session.getToken();
  if (!session.isSignedIn || !token) {
    return Response.json({ error: 'unauthenticated' }, { status: 401 });
  }

  try {
    const res = await fetch(`${ordersApiUrl()}/orders`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({ orders: [] }));
    return Response.json({ ...data, tokenClaims: readTokenClaims(token) }, { status: res.status });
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
