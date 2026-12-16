import { callAgent } from '@/lib/agent';

/** Sends one message of the signed-in person to Concierge. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { message?: unknown };
  return callAgent(request, '/chat', { message: body.message });
}
