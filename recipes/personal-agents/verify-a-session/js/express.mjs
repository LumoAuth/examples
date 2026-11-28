// An Express API that personal agents call. LumoAuth verifies the
// Poppy-Session header of each request before the route runs.
//
//   node personal-agents/verify-a-session/js/express.mjs
//
// PUBLIC_ORIGIN is the address that agents call, for example
// https://shop.example.com.
import express from 'express';
import { poppySession } from '@lumoauth/express';

const app = express();

// One check for each route, with the scopes that the route needs.
const poppy = (requiredScope) =>
  poppySession({
    baseUrl: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
    organization: process.env.LUMOAUTH_ORG_ID,
    clientId: process.env.LUMOAUTH_CLIENT_ID,
    clientSecret: process.env.LUMOAUTH_CLIENT_SECRET,
    // From configuration: the middleware never reads the Host header.
    publicOrigin: process.env.PUBLIC_ORIGIN ?? 'http://localhost:3000',
    requiredScope,
  });

// A refused request never gets here: the agent receives the response that
// LumoAuth worded, unchanged.
app.get('/api/orders', poppy('orders:read'), (req, res) => {
  const { clientId, userId, session, account } = req.poppy;
  res.json({ agent: clientId, user: userId, session: session.id, account: account.sub, orders: [] });
});

app.listen(Number(process.env.PORT ?? 3000), () => console.log('Orders API ready'));
