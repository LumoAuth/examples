// Watchfloor: the console of a security team for one LumoAuth organization.
//
// LumoAuth calls these routes. Each one checks a signature or a bearer token:
//   POST /webhooks/lumoauth   webhooks, signed with HMAC-SHA256
//   POST /ssf/receive         shared signals from LumoAuth (signed CAEP events)
//   POST /siem/ocsf           audit events from the log sink "Generic HTTP (OCSF)"
//   GET  /ssf/jwks.json       public key for the signals that Watchfloor sends
//
// People use these. They need a sign-in and the permission watchfloor.operate:
//   GET  /api/events                 everything that the console shows
//   GET  /api/audit-logs             the newest entries of the audit log
//   POST /api/agent/suspend|enable   the kill switch
//   POST /api/signal                 sends LumoAuth a signed "session revoked" event
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import { LumoAuthBackend, LumoAuthRateLimitError, lumoAuthMiddleware, requireAuth } from '@lumoauth/express';
import { createRemoteJWKSet } from 'jose';
import { loadDotEnv, readConfig } from './config.mjs';
import { SESSION_REVOKED, loadSigningKey, pushSignal, signSessionRevoked } from './ssf.mjs';
import { readOcsf, readOtlpLine, toOtlp, verifyBearer, verifySecurityEvent, verifyWebhookSignature } from './verify.mjs';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const DOCS = 'https://docs.lumoauth.dev';
const PERMISSION = 'watchfloor.operate';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const shortName = (uri) => uri.split('/').pop();

/** Keeps the newest rows. */
function feed(limit) {
  const rows = [];
  return { rows, add: (row) => { rows.unshift(row); rows.length = Math.min(rows.length, limit); } };
}

/** Remembers the IDs of the last deliveries. `add` returns false for a repeated one. */
function recentIds(limit = 2000) {
  const ids = new Set();
  return {
    add(id) {
      if (ids.has(id)) return false;
      ids.add(id);
      if (ids.size > limit) ids.delete(ids.values().next().value);
      return true;
    },
  };
}

/** A request that a program on this machine sent, not one that came through a proxy. */
function isLocalRequest(req) {
  const address = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  const proxied = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'via'].some((name) => req.headers[name]);
  return (address === '::1' || address.startsWith('127.')) && !proxied;
}

/** Reads the newest records of the file that the OpenTelemetry Collector writes. */
function readCollectorFile(file, limit) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    const { size } = fs.fstatSync(fd);
    const length = Math.min(size, 256 * 1024);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').split('\n').slice(size > length ? 1 : 0);
    return lines.flatMap((line) => {
      try {
        return line ? readOtlpLine(line) : [];
      } catch {
        return []; // The collector is still writing this line.
      }
    }).reverse().slice(0, limit);
  } finally {
    fs.closeSync(fd);
  }
}

export function createApp(env = process.env) {
  const config = readConfig(env);
  const key = loadSigningKey(config.keyPath);
  const jwks = createRemoteJWKSet(new URL(`${config.issuer}/.well-known/jwks.json`));
  const ready = config.missing.length === 0;

  const webhooks = feed(40);
  const signalsIn = feed(20);
  const signalsOut = feed(40);
  const siem = feed(40);
  const steps = feed(40);
  const deliveries = recentIds();
  const eventIds = recentIds();
  let agent = { id: config.agentId, name: null, status: 'unknown', readAt: 0 };

  const step = (title, ok, request, status, note, docs, claims) =>
    steps.add({ at: new Date().toISOString(), title, ok, request, status, note, docs: `${DOCS}/${docs}`, claims });

  /** Calls the Admin API with the key of the receiver. Waits when LumoAuth answers 429. */
  async function admin(method, route) {
    const url = `${config.issuer}${route}`;
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(url, { method, headers: { 'X-API-Key': config.apiKey, Accept: 'application/json' } });
      if (response.status === 429 && attempt < 3) {
        await sleep(Math.min(Number(response.headers.get('retry-after')) || attempt, 10) * 1000);
        continue;
      }
      const body = await response.json().catch(() => null);
      return { ok: response.ok, status: response.status, url, body, error: body?.message ?? body?.error ?? `HTTP ${response.status}` };
    }
  }

  async function refreshAgent(maxAge = 0) {
    if (Date.now() - agent.readAt < maxAge) return;
    agent.readAt = Date.now();
    const answer = await admin('GET', `/admin/agents/${encodeURIComponent(config.agentId)}`).catch(() => null);
    const data = answer?.body?.data ?? answer?.body;
    if (answer?.ok && data?.status) agent = { ...agent, name: data.name, status: data.status };
  }

  const app = express();
  app.disable('x-powered-by');
  // A tunnel or a reverse proxy on this machine or in its private network sets X-Forwarded-*.
  app.set('trust proxy', ['loopback', 'uniquelocal']);
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    next();
  });

  // --- Webhooks -----------------------------------------------------------
  // The signature covers the bytes of the body, so this route reads them unparsed.
  app.post('/webhooks/lumoauth', express.raw({ type: () => true, limit: '512kb' }), (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signature = req.get('X-LumoAuth-Signature');
    const refuse = (status, error, note) => {
      step('Refused a webhook', false, 'POST /webhooks/lumoauth', status, note, 'user-guide/integrations/webhooks');
      res.status(status).json({ error });
    };

    let deliveryId;
    let verified = 'signature';
    if (signature) {
      if (!config.webhookSecret) return refuse(503, 'not_configured', 'LUMOAUTH_WEBHOOK_SECRET has no value.');
      // After a rotation, LumoAuth also signs with the previous secret for a while.
      deliveryId =
        verifyWebhookSignature(signature, raw, config.webhookSecret) ??
        verifyWebhookSignature(req.get('X-LumoAuth-Signature-Previous'), raw, config.webhookSecret);
      if (!deliveryId) return refuse(401, 'invalid_signature', 'The signature is wrong, or it is older than 5 minutes.');
    } else {
      if (!config.allowUnsignedTunnel || !isLocalRequest(req)) {
        return refuse(401, 'missing_signature', 'The request had no X-LumoAuth-Signature header.');
      }
      deliveryId = req.get('X-LumoAuth-Delivery') ?? null;
      verified = 'lumo tunnel';
    }

    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return refuse(400, 'invalid_body', 'The body is not JSON.');
    }
    const firstTime = deliveryId === null || deliveries.add(deliveryId);
    // Answer at once. LumoAuth waits 5 seconds and repeats a delivery that failed.
    res.json({ received: true });
    if (!firstTime) return;

    // The signature covers the body, not the headers: take the event name from the body.
    const event = body.event ?? req.get('X-LumoAuth-Event') ?? 'unknown';
    const data = body.data ?? body;
    const details = data.metadata ?? {};
    webhooks.add({
      at: new Date().toISOString(),
      deliveryId,
      event,
      verified,
      subject: data.target_name ?? data.name ?? data.email ?? data.target_id ?? null,
      message: data.message ?? null,
      severity: details.severity ?? null,
    });
    step(`Webhook ${event}`, true, 'POST /webhooks/lumoauth', 200,
      verified === 'signature' ? 'The HMAC signature and the time are valid.' : 'Unsigned, from lumo tunnel on this machine.',
      event.startsWith('threat.') ? 'user-guide/security/threat-detection' : 'user-guide/integrations/webhooks');
    if (event.startsWith('agent.')) refreshAgent();
  });

  // --- Signals from LumoAuth ----------------------------------------------
  const sessions = new session.MemoryStore();

  /** Ends every console session of this person. Returns how many there were. */
  function endSessions(email) {
    return new Promise((resolve) => {
      sessions.all((_error, all) => {
        const ids = Object.entries(all ?? {}).filter(([, data]) => data.operator === email).map(([id]) => id);
        ids.forEach((id) => sessions.destroy(id));
        resolve(ids.length);
      });
    });
  }

  app.post('/ssf/receive', express.text({ type: () => true, limit: '64kb' }), async (req, res) => {
    const refuse = (status, err, description) => {
      step('Refused a signal', false, 'POST /ssf/receive', status, description, 'agents/shared-signals');
      res.status(status).json({ err, description });
    };
    if (!config.ssfBearer || !config.ssfAudience || !config.orgId) {
      return refuse(503, 'invalid_request', 'SSF_BEARER_TOKEN or SSF_AUDIENCE has no value.');
    }
    if (!verifyBearer(req.get('Authorization'), config.ssfBearer)) {
      return refuse(401, 'authentication_failed', 'The bearer token is wrong.');
    }
    let event;
    try {
      event = await verifySecurityEvent(String(req.body ?? '').trim(), {
        jwks,
        issuer: config.issuer,
        audience: config.ssfAudience,
      });
    } catch (error) {
      return refuse(400, 'invalid_request', `The event is not valid: ${error.message}`);
    }

    const { header, payload } = event;
    if (!eventIds.add(payload.jti)) return res.status(202).end();
    const subject = payload.sub_id?.email ?? payload.sub_id?.sub ?? payload.sub_id?.id ?? null;
    for (const [type, details] of Object.entries(payload.events ?? {})) {
      let effect = null;
      if (type === SESSION_REVOKED && payload.sub_id?.format === 'email') {
        const ended = await endSessions(String(subject).toLowerCase());
        effect = `Watchfloor ended ${ended} console session(s) of ${subject}.`;
      } else if (type === SESSION_REVOKED && subject === `agent_${config.agentId}`) {
        effect = 'Watchfloor reads the status of the agent again.';
        refreshAgent();
      }
      signalsOut.add({
        at: new Date().toISOString(),
        jti: payload.jti,
        type: shortName(type),
        subject,
        reason: details?.reason_admin?.en ?? null,
        effect,
      });
      step(`Signal ${shortName(type)} from LumoAuth`, true, 'POST /ssf/receive', 202,
        effect ?? 'The signature, the issuer and the audience are valid.', 'agents/shared-signals', { header, payload });
    }
    // 202 means "stored". LumoAuth repeats a push that gets another answer.
    return res.status(202).end();
  });

  app.get('/ssf/jwks.json', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json(key.jwks);
  });

  // --- Audit events from the log sink -------------------------------------
  app.post('/siem/ocsf',
    (req, res, next) => {
      if (!config.siemBearer) return res.status(503).json({ error: 'not_configured' });
      if (!verifyBearer(req.get('Authorization'), config.siemBearer)) return res.status(401).json({ error: 'unauthorized' });
      next();
    },
    express.json({ limit: '512kb' }),
    async (req, res) => {
      const rows = readOcsf(req.body);
      if (rows.length === 0) return res.status(400).json({ error: 'no_ocsf_event' });
      rows.forEach(siem.add);
      res.json({ accepted: rows.length });
      // Keep a copy in the collector. The console works without it.
      for (const row of rows) {
        await fetch(`${config.collectorUrl}/v1/logs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.siemBearer}` },
          body: JSON.stringify(toOtlp(row)),
          signal: AbortSignal.timeout(2000),
        }).catch(() => {});
      }
    });

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'watchfloor' }));

  // --- The console --------------------------------------------------------
  // The page itself holds no data. Before the setup is complete, it says what is missing.
  app.use(express.static(PUBLIC_DIR));

  if (!ready) {
    app.get('/api/me', (_req, res) => res.status(503).json({ error: 'not_configured', missing: config.missing }));
    return { app, config };
  }

  app.use(session({
    name: 'watchfloor',
    store: sessions,
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 8 * 60 * 60 * 1000 },
  }));
  // Adds /auth/login, /auth/callback and /auth/logout, and sets req.user.
  app.use(lumoAuthMiddleware({
    baseUrl: config.baseUrl,
    organization: config.orgId,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    scope: 'openid profile email abac:read',
  }));

  const lumo = new LumoAuthBackend({
    baseUrl: config.baseUrl,
    orgId: config.orgId,
    secretKey: config.apiKey,
    cache: { ttl: 30_000 }, // The kill switch and the signal ask without the cache.
  });

  /** Only a signed-in person with the permission may use /api. */
  const operator = ({ fresh }) => [
    requireAuth(),
    async (req, res, next) => {
      try {
        if (fresh) lumo.permissions.clearCache();
        const allowed = await lumo.permissions.check(PERMISSION, undefined, { userId: req.user.sub });
        if (!allowed) return res.status(403).json({ error: 'forbidden', message: `This needs the permission ${PERMISSION}.` });
      } catch (error) {
        if (!(error instanceof LumoAuthRateLimitError)) return next(error);
        return res.status(429).set('Retry-After', String(error.retryAfter ?? 5)).json({ error: 'rate_limited', message: 'Try again in a few seconds.' });
      }
      // A signal about this person ends the session. See endSessions().
      req.session.operator = String(req.user.email ?? '').toLowerCase();
      next();
    },
  ];
  const read = operator({ fresh: false });
  // A request that changes something must come from a page of Watchfloor itself.
  const change = [
    (req, res, next) =>
      config.origins.has(req.get('Origin')) ? next() : res.status(403).json({ error: 'wrong_origin', message: 'The request did not come from Watchfloor.' }),
    ...operator({ fresh: true }),
    express.json({ limit: '16kb' }),
  ];

  app.get('/api/me', read, (req, res) => {
    res.json({
      user: { name: req.user.name, email: req.user.email },
      orgId: config.orgId,
      analystEmail: config.analystEmail,
      optional: config.optional,
      requireCompliantDevice: config.requireCompliantDevice,
      portal: {
        'Log sinks': `${config.portal}/integrations/log-sinks`,
        'Alert channels': `${config.portal}/integrations/alert-channels`,
        'Threat detection': `${config.portal}/security/threat-detection`,
        'Security signals': `${config.portal}/agent-guard/security-signals`,
      },
    });
  });

  app.get('/api/events', read, async (_req, res) => {
    await refreshAgent(30_000);
    const records = [...siem.rows, ...readCollectorFile(config.collectorFile, 40).filter((row) => row.service !== 'watchfloor-ocsf')];
    res.json({
      agent: { id: agent.id, name: agent.name, status: agent.status },
      webhooks: webhooks.rows,
      signalsIn: signalsIn.rows,
      signalsOut: signalsOut.rows,
      siem: records.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 40),
      steps: steps.rows,
    });
  });

  app.get('/api/audit-logs', read, async (_req, res) => {
    const answer = await admin('GET', '/admin/audit-logs?limit=15');
    step('Read the audit log', answer.ok, `GET ${answer.url}`, answer.status, answer.ok ? null : answer.error, 'user-guide/compliance/audit-logs');
    if (!answer.ok) return res.status(502).json({ error: 'audit_log', message: answer.error });
    return res.json({ entries: answer.body?.data ?? [] });
  });

  /** Asks LumoAuth whether the device of this person is managed and compliant. */
  async function deviceDecision(req) {
    const url = `${config.issuer}/abac/check`;
    const response = await req.lumoAuth.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ resourceType: 'agent', resourceId: config.agentId, action: 'suspend' }),
    });
    const body = await response.json().catch(() => null);
    const allowed = response.ok && (body?.data ?? body)?.allowed === true;
    step('Device check for the kill switch', allowed, `POST ${url}`, response.status,
      allowed ? 'The device is managed and compliant.' : 'LumoAuth did not confirm a managed, compliant device.', 'integrations/device-posture');
    return allowed;
  }

  app.post('/api/agent/:action', change, async (req, res) => {
    const { action } = req.params;
    if (action !== 'suspend' && action !== 'enable') return res.status(404).json({ error: 'not_found' });
    if (action === 'suspend' && config.requireCompliantDevice && !(await deviceDecision(req))) {
      return res.status(403).json({ error: 'device_not_compliant', message: 'Use a managed and compliant device for the kill switch.' });
    }
    const route = action === 'suspend' ? 'disable' : 'enable';
    const answer = await admin('POST', `/admin/agents/${encodeURIComponent(config.agentId)}/${route}`);
    step(action === 'suspend' ? 'Suspended the agent' : 'Reactivated the agent', answer.ok, `POST ${answer.url}`, answer.status,
      answer.ok ? `By ${req.user.email}.` : answer.error, 'agents/governance');
    if (!answer.ok) return res.status(502).json({ error: 'kill_switch', message: answer.error });
    await refreshAgent();
    return res.json({ status: agent.status });
  });

  app.post('/api/signal', change, async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) return res.status(400).json({ error: 'email', message: 'Enter an email address.' });
    if (!config.inbound.streamId || !config.inbound.bearer) {
      return res.status(503).json({ error: 'not_configured', message: 'SSF_INBOUND_STREAM_ID or SSF_INBOUND_BEARER has no value.' });
    }
    const signal = signSessionRevoked(key, { ...config.inbound, email, reason: `Reported in Watchfloor by ${req.user.email}` });
    const answer = await pushSignal({ ...config, ...config.inbound }, signal.jwt);
    const ok = answer.status === 202;
    signalsIn.add({ at: new Date().toISOString(), jti: signal.payload.jti, subject: email, status: answer.status, error: answer.error });
    step('Sent LumoAuth a signal: session-revoked', ok, `POST ${answer.url}`, answer.status,
      ok ? `LumoAuth accepted the event about ${email}.` : answer.error, 'agents/shared-signals', { header: signal.header, payload: signal.payload });
    return res.status(ok ? 202 : 502).json(ok ? { jti: signal.payload.jti } : { error: 'signal_refused', message: answer.error });
  });

  app.use((error, _req, res, _next) => {
    console.error(error.message);
    if (!res.headersSent) res.status(error.status ?? 502).json({ error: 'request_failed', message: 'The request failed. See the log of the receiver.' });
  });

  return { app, config };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadDotEnv();
  const { app, config } = createApp();
  app.listen(config.port, () => {
    console.log(`Watchfloor is ready at ${config.localUrl}`);
    if (config.missing.length > 0) console.log(`Still missing in .env: ${config.missing.join(', ')}`);
  });
}
