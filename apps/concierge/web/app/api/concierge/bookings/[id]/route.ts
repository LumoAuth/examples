import { callAgent } from '@/lib/agent';

/** Asks where a booking stands. The agent buys the ticket when LumoAuth has the approval. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return callAgent(request, `/bookings/${encodeURIComponent((await params).id)}`);
}
