// Signs an analyst into "Northwind Research Desk" with PKCE and prints
// USER_ACCESS_TOKEN for .env.
//
// Run:
//   npm run signin
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { loadEnvFile, org, url } from './admin.mjs';

loadEnvFile();

const clientId = (process.env.LUMOAUTH_CLIENT_ID || '').trim();
const port = Number(process.env.SIGNIN_PORT || 3000);
const redirectUri = `http://localhost:${port}/auth/callback`;
const api = `${url}/orgs/${org}/api/v1`;

if (!org || !clientId) {
  console.error('Set LUMOAUTH_ORG_ID and LUMOAUTH_CLIENT_ID in .env first (run `npm run seed`).');
  process.exit(1);
}

const verifier = randomBytes(32).toString('base64url');
const state = randomBytes(16).toString('base64url');
const authorizeUrl =
  `${api}/oauth/authorize?` +
  new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile email offline_access documents:read warehouse:query reports:write',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });

const server = createServer(async (req, res) => {
  const reqUrl = new URL(req.url, redirectUri);
  if (reqUrl.pathname !== '/auth/callback') {
    res.writeHead(302, { Location: authorizeUrl });
    res.end();
    return;
  }

  const code = reqUrl.searchParams.get('code');
  if (reqUrl.searchParams.get('state') !== state || !code) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Sign-in failed: invalid state or missing authorization code.');
    return;
  }

  const tokenResp = await fetch(`${api}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });
  const tokens = await tokenResp.json();
  res.writeHead(tokenResp.ok ? 200 : 400, { 'Content-Type': 'text/plain' });
  res.end(
    tokenResp.ok
      ? 'Signed in as analyst. Return to your terminal and copy USER_ACCESS_TOKEN into .env.'
      : `Sign-in failed: ${tokens.error || tokenResp.status}`,
  );
  server.close();

  if (!tokenResp.ok) {
    console.error(`Token endpoint answered ${tokenResp.status}:`, tokens);
    process.exit(1);
  }

  console.log(`\nSigned in with scopes: ${tokens.scope}`);
  console.log('\n# Add this line to .env:');
  console.log(`USER_ACCESS_TOKEN=${tokens.access_token}`);
});

server.listen(port, () => {
  console.log(`Open http://localhost:${port} in your browser and sign in as an analyst.`);
});
