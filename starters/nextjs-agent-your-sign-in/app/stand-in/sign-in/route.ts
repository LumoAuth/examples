import { DEMO_USERS, SESSION_COOKIE, newSession, standIn } from '@/lib/stand-in';
import { appOrigin } from '@/lib/user';

// LOCAL STAND-IN: signs in a demo user without a password. Delete app/stand-in/
// when you use your real identity provider.
export async function POST(request: Request) {
  // Only a form of this application may start a session (CSRF).
  if (request.headers.get('origin') !== appOrigin()) return Response.json({ error: 'forbidden_origin' }, { status: 403 });
  const idp = standIn();
  if (!idp) return Response.json({ error: 'stand_in_not_available' }, { status: 404 });

  const form = await request.formData();
  const user = DEMO_USERS.find((candidate) => candidate.id === form.get('user'));
  if (!user) return Response.json({ error: 'unknown_user' }, { status: 400 });

  const session = newSession(idp, user);
  const secure = appOrigin().startsWith('https://') ? '; Secure' : '';
  return new Response(null, {
    status: 303,
    headers: {
      Location: '/',
      'Set-Cookie': `${SESSION_COOKIE}=${session.value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${session.maxAge}${secure}`,
    },
  });
}
