// Starts the Reports API, then calls it with a token for this API, with a
// token for another API, and with no token.
//
//   node oauth/verify-access-tokens/js/try.mjs
import { app } from './api.mjs';

const port = process.env.PORT ?? 4000;
const server = app.listen(port);

// A client asks for a token for one API: `resource` becomes the audience.
async function tokenFor(resource) {
  const response = await fetch(`${process.env.LUMOAUTH_URL}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1/oauth/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${process.env.CLIENT_ID}:${process.env.CLIENT_SECRET}`)}` },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'reports:read', resource }),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).access_token;
}

async function request(label, method, token) {
  const response = await fetch(`http://localhost:${port}/reports`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  // A refused request has `error` and `error_description` in its body.
  console.log(`${label} -> ${response.status} ${response.ok ? await response.text() : ''}`.trimEnd());
}

const mine = await tokenFor(process.env.API_RESOURCE ?? 'https://reports.example.com');
const other = await tokenFor('https://billing.example.com');
await request('GET /reports, token for this API', 'GET', mine);
await request('POST /reports, the same token', 'POST', mine);
await request('GET /reports, token for another API', 'GET', other);
await request('GET /reports, no token', 'GET');
server.close();
