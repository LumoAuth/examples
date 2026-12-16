// Signs a person in to Acme Assistant, as your app does, and prints the ID
// token of that person.
//
//   node delegation/cross-app-access/signin.mjs
//
// It reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, ASSISTANT_CLIENT_ID,
// ASSISTANT_CLIENT_SECRET and PORT. Open http://localhost:3000 and sign in.
// Your own app keeps the token in its session instead of printing it.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const { ASSISTANT_CLIENT_ID: clientId, ASSISTANT_CLIENT_SECRET: clientSecret } = process.env;
const api = `${process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev'}/orgs/${process.env.LUMOAUTH_ORG_ID}/api/v1`;
const port = process.env.PORT ?? 3000;
const redirectUri = `http://localhost:${port}/auth/callback`;

// State and PKCE prove that the callback belongs to this sign-in.
const verifier = randomBytes(32).toString('base64url');
const state = randomBytes(16).toString('base64url');
const authorizeUrl =
  `${api}/oauth/authorize?` +
  new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile email',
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
    headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }),
  });
  const tokens = await answer.json();
  res.end(answer.ok ? 'You are signed in. Go back to the terminal.' : 'The sign-in failed.');
  server.close();
  if (!answer.ok) return console.error(`LumoAuth answered ${answer.status}: ${tokens.error}`);

  console.log('Signed in.');
  console.log('\n# Set this before you run the recipe:');
  console.log(`export USER_ID_TOKEN=${JSON.stringify(tokens.id_token)}`);
});

server.listen(port, () => console.log(`Open http://localhost:${port} and sign in.`));
