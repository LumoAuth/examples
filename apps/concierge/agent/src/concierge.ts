/**
 * The HTTP interface of the agent. Only the server of the app calls it, so keep its port
 * private: the requests carry the access token of the signed-in person.
 */
import express, { type Response } from 'express';
import { LumoAuthBudgetExceededError } from '@lumoauth/agent';
import { answer } from './assistant.js';
import { continueBooking } from './bookings.js';
import { DelegationRefused, actFor, lumo } from './lumo.js';
import { FlowTracer, statusOf } from './tracer.js';

const PORT = Number(process.env.PORT || 4101);
const HOST = process.env.HOST || '127.0.0.1';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

/** Turns an error into an answer that a person can read. */
function fail(res: Response, error: unknown, tracer: FlowTracer): void {
  const steps = tracer.all();
  if (error instanceof DelegationRefused) {
    res.status(403).json({ error: 'LumoAuth does not let me act for you. Sign in again.', steps });
  } else if (error instanceof LumoAuthBudgetExceededError) {
    res.status(429).json({ error: 'I used up my budget for today. LumoAuth lets me work again tomorrow.', steps });
  } else {
    console.error('[agent]', error instanceof Error ? error.message : error);
    const status = statusOf(error);
    res.status(502).json({
      error: status ? `LumoAuth refused a request of mine (${status}).` : 'Something went wrong. Try again.',
      steps,
    });
  }
}

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', service: 'concierge-agent' });
});

/** One message of the signed-in person. */
app.post('/chat', async (req, res) => {
  const tracer = new FlowTracer();
  const { message, userEmail, userAccessToken } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof message !== 'string' || !message.trim() || typeof userEmail !== 'string' || typeof userAccessToken !== 'string') {
    res.status(400).json({ error: 'message, userEmail and userAccessToken are required.' });
    return;
  }
  try {
    const person = await actFor(userAccessToken, tracer);
    const turn = await answer(message.trim().slice(0, 500), person, userEmail, tracer);
    res.json({ ...turn, steps: tracer.all() });
  } catch (error) {
    fail(res, error, tracer);
  }
});

/** Where a booking stands. After the person allowed it, this call buys the ticket. */
app.post('/bookings/:id', async (req, res) => {
  const tracer = new FlowTracer();
  const { userId, userAccessToken } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof userId !== 'string' || typeof userAccessToken !== 'string') {
    res.status(400).json({ error: 'userId and userAccessToken are required.' });
    return;
  }
  try {
    const booking = await continueBooking(req.params.id, userId, userAccessToken, tracer);
    if (booking) res.json({ booking, steps: tracer.all() });
    else res.status(404).json({ error: 'You have no such booking.' });
  } catch (error) {
    fail(res, error, tracer);
  }
});

/** What LumoAuth knows about Concierge: capabilities, budget and connections. */
app.get('/state', async (_req, res) => {
  const tracer = new FlowTracer();
  try {
    const [identity, budget, connections] = await Promise.all([
      lumo.getCurrentAgent(),
      lumo.budget(),
      lumo.listConnections(),
    ]);
    res.json({
      capabilities: identity.capabilities ?? [],
      budget,
      connections: connections.map(({ connectionId, name, scopes }) => ({ connectionId, name, scopes })),
    });
  } catch (error) {
    fail(res, error, tracer);
  }
});

app.listen(PORT, HOST, () => {
  console.log(`[agent] Concierge listens on http://${HOST}:${PORT}`);
});
