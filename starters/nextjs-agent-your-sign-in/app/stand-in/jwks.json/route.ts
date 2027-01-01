import { standIn } from '@/lib/stand-in';

// LOCAL STAND-IN: publishes the public key that verifies its tokens, as every
// identity provider does. LumoAuth reads no keys from a loopback address, so
// the registration of the stand-in holds the same key itself (`npm run setup`
// prints it).
export const dynamic = 'force-dynamic';

export function GET() {
  const idp = standIn();
  if (!idp) return Response.json({ error: 'stand_in_not_available' }, { status: 404 });
  return Response.json({ keys: [idp.publicJwk] });
}
