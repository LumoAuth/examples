// The server side of an approvals inbox in your own app. An approver signs
// in, and the server lists and decides the requests of agents with the token
// of that person.
//
//   node approvals/inbox-in-your-app/js/server.mjs
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import { LumoAuthBackend, lumoAuthMiddleware, requireAuth } from '@lumoauth/express';

const baseUrl = process.env.LUMOAUTH_URL ?? 'https://app.lumoauth.dev';
const orgId = process.env.LUMOAUTH_ORG_ID;
const port = process.env.PORT ?? 3000;

const app = express();
app.use(express.json());
app.use(
  session({
    // Use a fixed secret and a real session store outside a test.
    secret: process.env.SESSION_SECRET ?? randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    // A browser does not send a lax cookie with a form that another site
    // posts. So no other site can approve a request in the name of the approver.
    cookie: { httpOnly: true, sameSite: 'lax' },
  }),
);

// Adds /auth/login, /auth/callback and /auth/logout. The scope jit:approve
// makes the token of the approver valid for the calls below.
app.use(
  lumoAuthMiddleware({
    baseUrl,
    organization: orgId,
    clientId: process.env.LUMOAUTH_CLIENT_ID,
    scope: 'openid profile email jit:approve',
  }),
);

// The token of the signed-in approver. The middleware keeps it in the session.
const approverToken = (req) => req.session.__lumoAuth.tokens.access_token;
const approver = requireAuth({ scopes: ['jit:approve'] });

app.get('/', (req, res) => {
  if (!req.user) return res.redirect('/auth/login');
  res.sendFile(fileURLToPath(new URL('../inbox.html', import.meta.url)));
});

// The queue: the requests that this person may decide.
app.get('/api/approvals', approver, async (req, res) => {
  const lumo = new LumoAuthBackend({ baseUrl, orgId, secretKey: approverToken(req) });
  try {
    res.json(await lumo.jit.listPendingRequests());
  } catch (error) {
    // A person without jit.approve gets 403, unless a request waits for their own consent.
    res.status(error.statusCode ?? 500).json(error.body ?? { error: error.code });
  }
});

// A decision. The SDK has no call for it, so this is plain HTTP.
app.post('/api/approvals/:id/:decision', approver, async (req, res) => {
  const { id, decision } = req.params;
  if (decision !== 'approve' && decision !== 'deny') return res.status(404).end();
  if (!req.is('application/json')) return res.status(415).end();
  const note = req.body?.note || undefined;
  const answer = await fetch(`${baseUrl}/orgs/${orgId}/api/v1/jit/${decision}/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${approverToken(req)}`, 'Content-Type': 'application/json' },
    // Notes and reasons stay inside the organization. The agent does not see them.
    body: JSON.stringify(decision === 'approve' ? { notes: note } : { reason: note }),
  });
  const result = await answer.json();
  console.log(`${id}: ${result.status ?? result.error}`);
  // LumoAuth checks who may decide. Pass its answer on, also a refusal.
  res.status(answer.status).json(result);
});

app.listen(port, () => console.log(`inbox: http://localhost:${port}`));
