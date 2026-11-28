// A Next.js route that personal agents call. LumoAuth verifies the
// Poppy-Session header of each request before the handler runs.
//
//   cd personal-agents/verify-a-session/js/nextjs && npm install && npm run dev
//
// PUBLIC_ORIGIN is the address that agents call, for example
// https://shop.example.com.
import { withPoppySession } from '@lumoauth/nextjs/server';

// A refused request never reaches the handler: the agent receives the
// response that LumoAuth worded, unchanged.
export const GET = withPoppySession(
  {
    domain: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
    orgId: process.env.LUMOAUTH_ORG_ID,
    clientId: process.env.LUMOAUTH_CLIENT_ID,
    clientSecret: process.env.LUMOAUTH_CLIENT_SECRET,
    // From configuration: the helper never reads the Host header.
    publicOrigin: process.env.PUBLIC_ORIGIN ?? 'http://localhost:3000',
    requiredScope: 'orders:read',
  },
  async (request, { poppy }) =>
    Response.json({
      agent: poppy.clientId,
      user: poppy.userId,
      session: poppy.session.id,
      account: poppy.account!.sub,
      orders: [],
    }),
);
