import { callAgent } from '@/lib/agent';

/** Capabilities, budget and connections of Concierge, as LumoAuth knows them. */
export async function GET(request: Request) {
  return callAgent(request, '/state');
}
