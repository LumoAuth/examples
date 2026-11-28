// Signs a person in to Acme Calendar, as your app does, and prints the tokens
// of that person. The person allows the scopes calendar:read and calendar:write.
//
//   node delegation/act-for-a-user/signin.mjs
//
// It reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, LUMOAUTH_CLIENT_ID and PORT. Open
// http://localhost:3000 and sign in. Your own app keeps the tokens in its
// session instead of printing them.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const api = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
const clientId = process.env.LUMOAUTH_CLIENT_ID;
const port = process.env.PORT ?? 3000;
const redirectUri = `http://localhost:${port}/auth/callback`;

// A public application proves with PKCE that the callback belongs to this sign-in.
const verifier = randomBytes(32).toString('base64url');
const state = randomBytes(16).toString('base64url');
const authorizeUrl =
  `${api}/oauth/authorize?` +
  new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    // offline_access gives a refresh token: the delegation ends when it is revoked.
    scope: 'openid profile email offline_access calendar:read calendar:write',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== '/auth/callback') return res.writeHead(302, { Location: authorizeUrl }).end();
  const code = url.searchParams.get('code');
  if (url.searchParams.get('state') !== state || !code) return res.writeHead(400).end('The sign-in failed.');

  const answer = await fetch(`${api}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }),
  });
  const tokens = await answer.json();
  res.end(answer.ok ? 'You are signed in. Go back to the terminal.' : 'The sign-in failed.');
  server.close();
  if (!answer.ok) return console.error(`LumoAuth answered ${answer.status}: ${tokens.error}`);

  console.log(`Signed in, with the scopes: ${tokens.scope}`);
  console.log('\n# Set these before you run the recipe:');
  console.log(`export USER_ACCESS_TOKEN=${JSON.stringify(tokens.access_token)}`);
  console.log(`export USER_REFRESH_TOKEN=${JSON.stringify(tokens.refresh_token)}`);
});

server.listen(port, () => console.log(`Open http://localhost:${port} and sign in.`));
