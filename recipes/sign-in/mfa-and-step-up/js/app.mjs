// A web app that calls the Payouts API for a signed-in person. When the API
// asks for a stronger or a more recent sign-in, the app sends the person to
// LumoAuth again with the values of the challenge, then repeats the call.
//
//   node sign-in/mfa-and-step-up/js/app.mjs
//
// Then open http://localhost:3000.
import express from 'express';
import session from 'express-session';
import { AuthModule } from '@lumoauth/client';
import { api, API_RESOURCE } from './api.mjs';

const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const apiUrl = (process.env.API_URL ?? 'http://localhost:4001').replace(/\/+$/, '');
const redirectUri = `${appUrl}/callback`;

const auth = new AuthModule({
  baseUrl: process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev',
  orgId: process.env.LUMOAUTH_ORG_ID,
  clientId: process.env.LUMOAUTH_CLIENT_ID,
});

const app = express();
app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'lax' } }));

// Sends the browser to LumoAuth. A step-up adds acr_values and max_age.
async function startSignIn(req, res, stepUp = {}) {
  const extraParams = { resource: API_RESOURCE, ...stepUp };
  const { url, codeVerifier, state } = await auth.buildAuthorizationUrl({ redirectUri, extraParams });
  // After a step-up, the callback repeats the payout.
  req.session.flow = { codeVerifier, state, repeatPayout: Object.keys(stepUp).length > 0 };
  res.redirect(303, url);
}

function callApi(req, method, path) {
  return fetch(apiUrl + path, { method, headers: { Authorization: `Bearer ${req.session.accessToken}` } });
}

// Reads the parameters of a challenge, for example acr_values="urn:lumoauth:acr:mfa".
function parseChallenge(header) {
  return Object.fromEntries([...(header ?? '').matchAll(/(\w+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

async function sendPayout(req, res, afterStepUp = false) {
  const answer = await callApi(req, 'POST', '/payouts');
  const challenge = parseChallenge(answer.headers.get('www-authenticate'));
  if (answer.status === 401 && challenge.error === 'insufficient_user_authentication') {
    console.log(`POST /payouts  -> 401 ${challenge.error}, acr_values="${challenge.acr_values}", max_age="${challenge.max_age}"`);
    // Ask once. A refusal right after the step-up is shown, not repeated.
    if (!afterStepUp) {
      const stepUp = Object.fromEntries(['acr_values', 'max_age'].filter((name) => challenge[name]).map((name) => [name, challenge[name]]));
      return startSignIn(req, res, stepUp);
    }
  }
  if (!answer.ok) return res.status(answer.status).send(`<p>The payout was refused (${answer.status}).</p><a href="/">Back</a>`);
  const body = await answer.json();
  console.log(`POST /payouts  -> ${answer.status} ${body.payout}, signed in with: ${body.amr.join(' ')} (${body.acr})`);
  res.send(`<p>Payout sent: ${body.amount}.</p><a href="/">Back</a>`);
}

app.get('/login', (req, res) => startSignIn(req, res));

app.get('/callback', async (req, res) => {
  const flow = req.session.flow;
  if (!flow || req.query.state !== flow.state) return res.status(400).send('No sign-in in progress.');
  const tokens = await auth.exchangeCodeForTokens({
    code: req.query.code,
    codeVerifier: flow.codeVerifier,
    redirectUri,
    clientSecret: process.env.LUMOAUTH_CLIENT_SECRET,
  });
  // A new session ID after each sign-in, so that an ID from before is worth nothing.
  await new Promise((resolve, reject) => req.session.regenerate((error) => (error ? reject(error) : resolve())));
  req.session.accessToken = tokens.access_token;
  if (flow.repeatPayout) return sendPayout(req, res, true);
  res.redirect('/');
});

app.get('/', async (req, res) => {
  if (!req.session.accessToken) return res.send('<p>Nobody is signed in.</p><a href="/login">Sign in</a>');
  const answer = await callApi(req, 'GET', '/balance');
  if (!answer.ok) return res.send('<p>The session has ended.</p><a href="/login">Sign in</a>');
  const body = await answer.json();
  console.log(`GET  /balance  -> ${answer.status}, signed in with: ${body.amr.join(' ')}`);
  res.send(
    `<p>Balance: ${body.balance}</p>` +
      '<form method="post" action="/payouts"><button>Send 250.00 EUR</button></form>',
  );
});

app.post('/payouts', (req, res) => sendPayout(req, res));

api.listen(new URL(apiUrl).port || 4001);
app.listen(new URL(appUrl).port || 3000, () => console.log(`Listening on ${appUrl}`));
