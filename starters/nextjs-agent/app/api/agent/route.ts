import { NextResponse } from 'next/server';
import { verifyBearerRequest } from '@lumoauth/nextjs/server';
import { lumo, lumoError } from '@/lib/lumo';

/**
 * Sample agent endpoint. Only a person who signed in to this app may call it.
 * The page sends the person's access token, and `verifyBearerRequest` checks
 * its signature, issuer and expiry, and that it was issued to this app.
 *
 * The agent's own access token carries the agent's identity.
 * `agent.isAllowed` returns a boolean: true when the agent has the capability
 * `reports:send` and no policy denies the action.
 */
export async function POST(req: Request) {
  const person = await verifyBearerRequest(req, {
    resource: process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID!,
  });
  if (person instanceof Response) return person;

  const { task } = await req.json();

  let allowed: boolean;
  try {
    allowed = await lumo.agent.isAllowed('reports:send', { task });
  } catch (err) {
    return lumoError(err);
  }
  if (!allowed) {
    return NextResponse.json({ error: 'denied', capability: 'reports:send' }, { status: 403 });
  }

  // Pretend the agent did some work.
  return NextResponse.json({
    ok: true,
    task,
    message: 'Agent completed task without human-in-the-loop.',
  });
}
