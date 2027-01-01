import { SESSION_COOKIE } from '@/lib/stand-in';
import { appOrigin } from '@/lib/user';

// LOCAL STAND-IN: ends the session of the demo user.
export async function POST(request: Request) {
  if (request.headers.get('origin') !== appOrigin()) return Response.json({ error: 'forbidden_origin' }, { status: 403 });
  return new Response(null, {
    status: 303,
    headers: { Location: '/', 'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` },
  });
}
