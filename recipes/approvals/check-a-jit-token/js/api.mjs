// An API that approves invoices. It accepts only a just-in-time token that a
// person approved for exactly this invoice.
//
//   node approvals/check-a-jit-token/js/api.mjs
import express from 'express';
import { missingAuthorizationDetails } from '@lumoauth/mcp';

const api = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
const credentials = Buffer.from(`${process.env.API_CLIENT_ID}:${process.env.API_CLIENT_SECRET}`).toString('base64');
const port = process.env.PORT ?? 3000;

// Asks LumoAuth about the token. The answer is "active" only while the token
// is unexpired and not revoked, and while its task still runs.
async function introspect(token) {
  const answer = await fetch(`${api}/oauth/introspect`, {
    method: 'POST',
    headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
  });
  if (!answer.ok) throw new Error(`LumoAuth answered ${answer.status} to the introspection`);
  return answer.json();
}

const app = express();

app.post('/invoices/:id/approve', async (req, res) => {
  const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  // An approval has consequences, so the API asks on every call.
  const claims = token ? await introspect(token) : { active: false };
  if (!claims.active || claims.jit !== true) {
    return res.status(401).set('WWW-Authenticate', 'Bearer error="invalid_token"').json({ error: 'invalid_token' });
  }

  // The approval that this call needs: this action, on this invoice.
  const needed = { type: 'invoices', actions: ['approve'], identifier: req.params.id };
  if (missingAuthorizationDetails([needed], claims.authorization_details ?? []).length > 0) {
    // The hint names the approval to ask for, in the form that the agent sends to LumoAuth.
    return res
      .status(403)
      .set('WWW-Authenticate', 'Bearer error="insufficient_authorization_details"')
      .set('Insufficient-Authorization-Details', Buffer.from(JSON.stringify(needed)).toString('base64'))
      .json({
        error: 'insufficient_authorization_details',
        error_description: `The token does not approve invoice ${req.params.id}.`,
        authorization_details_hint: needed,
      });
  }

  console.log(`${req.params.id}: approved for ${claims.client_id}`);
  res.json({ invoice: req.params.id, status: 'approved' });
});

app.listen(port, () => console.log(`invoice api: http://localhost:${port}`));
