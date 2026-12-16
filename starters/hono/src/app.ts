import { Hono } from 'hono';
import { requirePermission, requireToken, type AuthEnv } from './auth.js';

const app = new Hono<AuthEnv>();

// For everybody.
app.get('/', (c) => c.json({ message: 'Hello, everybody.' }));

// For a valid access token.
app.get('/me', requireToken, (c) => c.json({ sub: c.var.claims.sub }));

// For a person who holds the permission.
app.put('/documents/:id', requireToken, requirePermission('documents.edit'), (c) =>
  c.json({ document: c.req.param('id'), saved: true }),
);

export default app;
