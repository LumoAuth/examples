// An API of your product that serves each customer its own data. It reads the
// customer organization and the role from the access token.
//
//   node b2b/customer-organizations/js/api.mjs
//
// Then call it with the access token of a signed-in member:
//
//   curl http://localhost:3001/customers/northwind-labs/invoices -H "Authorization: Bearer $ACCESS_TOKEN"
import express from 'express';
import { verifyAccessToken } from '@lumoauth/agent';

const issuer = `${process.env.LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
// A token with no resource parameter names the application as its audience.
const audience = process.env.LUMOAUTH_CLIENT_ID;

const invoices = {
  'northwind-labs': [{ number: 'NW-1001', total: '420.00 EUR' }],
  'globex': [{ number: 'GX-2001', total: '99.00 EUR' }],
};

const app = express();

app.get('/customers/:slug/invoices', async (req, res) => {
  let claims;
  try {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    claims = await verifyAccessToken(token, { issuer, resource: audience });
  } catch {
    return res.status(401).json({ error: 'invalid_token' });
  }
  // LumoAuth sets the claims only for an active member of an active
  // organization. A member of Northwind Labs never gets the slug of Globex.
  if (claims.org_slug !== req.params.slug) {
    return res.status(403).json({ error: 'not_your_organization' });
  }
  // An organization role is a name. Your code gives it a meaning.
  if (!['owner', 'admin'].includes(claims.org_role)) {
    return res.status(403).json({ error: 'role_not_allowed', role: claims.org_role });
  }
  res.json({ organization: claims.org_slug, role: claims.org_role, invoices: invoices[req.params.slug] ?? [] });
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`The API listens on http://localhost:${port}`));
