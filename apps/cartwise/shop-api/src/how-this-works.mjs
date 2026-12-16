// First-run configuration check and interactive "How this works" dashboard for
// Cartwise Shop API.
//
// Security rule: never store, log, or display raw Poppy-Session headers,
// Authorization tokens, DPoP proofs, or client secrets. Decode only the public
// JWT header and payload claims for inspection.

const MAX_EVENTS = 60;

export const DOCS = {
  protocol: 'https://docs.lumoauth.dev/agents/personal-agent-protocol',
  discovery: 'https://docs.lumoauth.dev/agents/personal-agent-protocol#serve-the-documents',
  verify: 'https://docs.lumoauth.dev/agents/personal-agent-protocol-verify',
  errors: 'https://docs.lumoauth.dev/agents/personal-agent-protocol#errors',
  dpop: 'https://docs.lumoauth.dev/oauth/security',
  cimd: 'https://docs.lumoauth.dev/mcp/client-id-metadata-documents',
  tasks: 'https://docs.lumoauth.dev/agents/personal-agent-protocol#tasks-and-feedback',
  browserJoin: 'https://docs.lumoauth.dev/agents/personal-agent-protocol-sample#browser-join',
  accountSelfService: 'https://docs.lumoauth.dev/user-guide/user-management/account-self-service',
  auditLogs: 'https://docs.lumoauth.dev/user-guide/compliance/audit-logs',
};

function decodeBase64UrlJson(segment) {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Decode a compact JWT into safe header + payload claims without retaining the
 * raw token or signature bytes. Also decodes nested `poppy_dlg` delegations.
 */
export function decodeJwtSafe(rawJwt) {
  if (typeof rawJwt !== 'string') return null;
  const parts = rawJwt.trim().split('.');
  if (parts.length !== 3) return null;
  const header = decodeBase64UrlJson(parts[0]);
  const payload = decodeBase64UrlJson(parts[1]);
  if (!header || !payload) return null;

  const safeHeader = { ...header };
  let delegation = null;
  if (typeof header.poppy_dlg === 'string') {
    delegation = decodeJwtSafe(header.poppy_dlg);
    safeHeader.poppy_dlg = '[decoded below]';
  }
  const safePayload = { ...payload };
  if (typeof safePayload.ath === 'string' && safePayload.ath.length > 16) {
    safePayload.ath = `${safePayload.ath.slice(0, 12)}... (SHA-256 hash of access token)`;
  }

  return {
    header: safeHeader,
    payload: safePayload,
    ...(delegation ? { delegation } : {}),
  };
}

/** Extract safe decoded token metadata from forwarded Poppy headers. */
export function inspectProtocolHeaders(headers = {}) {
  const byLower = {};
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      byLower[String(k).toLowerCase()] = String(v);
    }
  } else if (headers && typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (typeof v === 'string') byLower[k.toLowerCase()] = v;
      else if (Array.isArray(v) && v.length > 0) byLower[k.toLowerCase()] = v.join(', ');
    }
  }

  const decoded = {};
  if (byLower['poppy-session']) {
    const parsed = decodeJwtSafe(byLower['poppy-session']);
    if (parsed) decoded.poppy_session = parsed;
  }
  if (byLower.dpop) {
    const parsed = decodeJwtSafe(byLower.dpop);
    if (parsed) decoded.dpop_proof = parsed;
  }
  if (byLower.authorization) {
    const [scheme, token] = byLower.authorization.split(/\s+/, 2);
    const parsed = token ? decodeJwtSafe(token) : null;
    decoded.authorization = {
      scheme: scheme || 'unknown',
      claims: parsed ? parsed.payload : 'opaque token (validated by LumoAuth)',
    };
  }
  return Object.keys(decoded).length > 0 ? decoded : null;
}

/** Build the first-run configuration check with direct LumoAuth portal links. */
export function getConfigStatus(config) {
  const portalBase = config.customDomain
    ? `https://${config.customDomain}/portal`
    : `${config.baseUrl}/orgs/${config.orgId || '<org>'}/portal`;

  const items = [
    {
      name: config.customDomain ? 'LUMOAUTH_CUSTOM_DOMAIN' : 'LUMOAUTH_ORG_ID',
      required: true,
      present: Boolean(config.customDomain || config.orgId),
      valuePreview: config.customDomain || config.orgId || '(missing)',
      description: 'Your LumoAuth organization slug or custom domain.',
      portalLabel: 'Open organization portal',
      portalHref: `${portalBase}/`,
    },
    {
      name: 'LUMOAUTH_CLIENT_ID',
      required: true,
      present: Boolean(config.clientId),
      valuePreview: config.clientId || '(missing)',
      description: 'Confidential application with the `poppy:verify` scope (printed by `npm run seed`).',
      portalLabel: 'Manage applications',
      portalHref: `${portalBase}/applications`,
    },
    {
      name: 'LUMOAUTH_CLIENT_SECRET',
      required: true,
      present: Boolean(config.clientSecret),
      valuePreview: config.clientSecret ? 'configured (hidden)' : '(missing)',
      description: 'Client secret of the confidential verification application.',
      portalLabel: 'Rotate or view applications',
      portalHref: `${portalBase}/applications`,
    },
    {
      name: 'COMPANY_DOMAIN',
      required: true,
      present: Boolean(config.companyDomain),
      valuePreview: config.companyDomain || '(missing)',
      description: 'Company domain registered under Personal Agent Protocol settings.',
      portalLabel: 'Personal agents settings',
      portalHref: `${portalBase}/personal-agents`,
    },
    {
      name: 'PUBLIC_ORIGIN',
      required: true,
      present: Boolean(config.publicOrigin),
      valuePreview: config.publicOrigin || '(missing)',
      description: 'Public URL that agents call (compared against Session JWT `htu`).',
      portalLabel: 'Session verification guide',
      portalHref: DOCS.verify,
    },
  ];

  const missing = items.filter((item) => item.required && !item.present);
  return {
    ready: missing.length === 0,
    missing: missing.map((item) => item.name),
    portalBase,
    accountConsentsHref: config.customDomain
      ? `https://${config.customDomain}/account/consents`
      : `${config.baseUrl}/account/consents?orgId=${encodeURIComponent(config.orgId || '')}`,
    items,
  };
}

/** Live ring-buffer store of Personal Agent Protocol steps for `/how-this-works`. */
export class HowThisWorksStore {
  constructor() {
    this.sequence = 0;
    this.events = [];
    this.activeSessions = new Map();
    this.listeners = new Set();
  }

  record(entry) {
    const event = {
      id: `step_${++this.sequence}`,
      timestamp: new Date().toISOString(),
      title: entry.title,
      state: entry.state || 'done',
      request: entry.request || null,
      status: entry.status ?? null,
      note: entry.note || '',
      error: entry.error || null,
      verified: entry.verified || null,
      tokens: entry.tokens || null,
      docsHref: entry.docsHref || DOCS.protocol,
    };
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) {
      this.events.length = MAX_EVENTS;
    }

    if (entry.verified?.session?.sid && entry.verified?.clientId) {
      const key = `${entry.verified.clientId}::${entry.verified.session.sid}`;
      this.activeSessions.set(key, {
        key,
        sessionId: entry.verified.session.id,
        sid: entry.verified.session.sid,
        clientId: entry.verified.clientId,
        clientName: entry.verified.clientName,
        userId: entry.verified.userId,
        signedIn: entry.verified.signedIn,
        accountSub: entry.verified.account?.sub ?? null,
        scopes: entry.verified.account?.scopes ?? [],
        tokenType: entry.verified.account?.tokenType ?? null,
        status: 'active',
        lastSeenAt: event.timestamp,
      });
    }

    this.broadcast({ type: 'event', event, sessions: this.listSessions() });
    return event;
  }

  markSessionEnded(clientId, sid) {
    const key = `${clientId}::${sid}`;
    const existing = this.activeSessions.get(key);
    if (existing) {
      existing.status = 'ended';
      existing.lastSeenAt = new Date().toISOString();
      this.broadcast({ type: 'sessions', sessions: this.listSessions() });
    }
  }

  listEvents() {
    return this.events;
  }

  listSessions() {
    return [...this.activeSessions.values()].sort((a, b) =>
      b.lastSeenAt.localeCompare(a.lastSeenAt),
    );
  }

  subscribe(res) {
    this.listeners.add(res);
    return () => {
      this.listeners.delete(res);
    };
  }

  broadcast(payload) {
    const chunk = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.listeners) {
      try {
        res.write(chunk);
      } catch {
        this.listeners.delete(res);
      }
    }
  }
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function renderConfigCard(configStatus) {
  const rows = configStatus.items
    .map(
      (item) => `
      <tr class="${item.present ? 'ok' : 'missing'}">
        <td><code>${escapeHtml(item.name)}</code></td>
        <td><span class="pill ${item.present ? 'pill-ok' : 'pill-err'}">${item.present ? 'Set' : 'Missing'}</span></td>
        <td><code>${escapeHtml(item.valuePreview)}</code></td>
        <td>
          ${escapeHtml(item.description)}
          <a href="${escapeHtml(item.portalHref)}" target="_blank" rel="noreferrer">${escapeHtml(item.portalLabel)} &rarr;</a>
        </td>
      </tr>`,
    )
    .join('');

  return `
    <section class="card ${configStatus.ready ? 'card-ready' : 'card-warn'}">
      <div class="card-head">
        <div>
          <h2>${configStatus.ready ? 'Configuration ready' : 'Finish setup before agents connect'}</h2>
          <p class="muted">
            ${
              configStatus.ready
                ? 'Cartwise can serve discovery documents and verify Poppy-Session headers with LumoAuth.'
                : 'Copy .env.example to .env, add LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY, then run <code>npm run seed</code>.'
            }
          </p>
        </div>
        <span class="pill ${configStatus.ready ? 'pill-ok' : 'pill-err'}">
          ${configStatus.ready ? 'Ready' : `${configStatus.missing.length} missing`}
        </span>
      </div>
      <table class="tbl">
        <thead>
          <tr><th>Setting</th><th>Status</th><th>Value</th><th>Where to create it</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

const BASE_CSS = `
  :root { color-scheme: light dark; --bg:#0f1117; --card:#171a23; --border:#2a2f3e; --fg:#f2f4f8; --muted:#9aa3b2; --ok:#22c55e; --err:#ef4444; --accent:#60a5fa; }
  @media (prefers-color-scheme: light) {
    :root { --bg:#f8fafc; --card:#ffffff; --border:#e2e8f0; --fg:#0f172a; --muted:#475569; --ok:#15803d; --err:#b91c1c; --accent:#1d4ed8; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.55 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); }
  main { max-width: 1120px; margin: 0 auto; padding: 28px 20px 56px; display: grid; gap: 20px; }
  header.top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 16px; }
  h1 { margin: 0; font-size: 22px; }
  h2 { margin: 0 0 6px; font-size: 16px; }
  p { margin: 0; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  nav { display: flex; flex-wrap: wrap; gap: 14px; font-weight: 500; }
  .muted { color: var(--muted); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px; display: grid; gap: 14px; }
  .card-warn { border-color: var(--err); }
  .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .pill-ok { background: color-mix(in srgb, var(--ok) 18%, transparent); color: var(--ok); }
  .pill-err { background: color-mix(in srgb, var(--err) 18%, transparent); color: var(--err); }
  .pill-method { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); font-family: ui-monospace, monospace; }
  .tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
  .tbl th, .tbl td { text-align: left; padding: 8px 10px; border-top: 1px solid var(--border); vertical-align: top; }
  .tbl th { color: var(--muted); font-weight: 600; border-top: 0; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
  pre { margin: 8px 0 0; padding: 12px; background: color-mix(in srgb, var(--bg) 75%, var(--card)); border: 1px solid var(--border); border-radius: 8px; overflow-x: auto; }
  .grid-2 { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(280px, 1fr); gap: 20px; align-items: start; }
  @media (max-width: 860px) { .grid-2 { grid-template-columns: 1fr; } }
  .step { border-top: 1px solid var(--border); padding: 12px 0; display: grid; gap: 6px; }
  .step:first-child { border-top: 0; padding-top: 0; }
  .step-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  details summary { cursor: pointer; font-weight: 500; color: var(--accent); }
  button.btn { background: transparent; color: var(--fg); border: 1px solid var(--border); border-radius: 8px; padding: 5px 10px; cursor: pointer; font-size: 12px; font-weight: 600; }
  button.btn:hover { border-color: var(--accent); }
  button.btn-danger { border-color: var(--err); color: var(--err); }
`;

export function renderHomePage({ configStatus, catalog, config }) {
  const rows = catalog
    .map(
      (item) => `
      <tr>
        <td><strong>${escapeHtml(item.name)}</strong><br><span class="muted">${escapeHtml(item.roaster)} · ${escapeHtml(item.tasting_notes.join(', '))}</span></td>
        <td><code>${escapeHtml(item.sku)}</code></td>
        <td>$${item.price_usd.toFixed(2)}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Cartwise — Specialty Coffee for Personal Agents</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>
    <header class="top">
      <div>
        <h1>Cartwise Coffee Co.</h1>
        <p class="muted">Example shop accepting Personal Agent Protocol 1.0 requests verified by LumoAuth.</p>
      </div>
      <nav>
        ${config.dashboard ? '<a href="/how-this-works">How this works</a>' : ''}
        <a href="/.well-known/poppy.json">poppy.json</a>
        <a href="/.well-known/oauth-protected-resource">oauth-protected-resource</a>
        <a href="/openapi.json">openapi.json</a>
        <a href="/orders">Orders page</a>
      </nav>
    </header>

    ${config.dashboard || !configStatus.ready ? renderConfigCard(configStatus) : ''}

    <section class="card">
      <div>
        <h2>Specialty Coffee Catalog</h2>
        <p class="muted">Personal agents browse <code>GET /api/catalog</code> signed out, keep a cart per Session, and sign the customer in for <code>orders:read</code> and <code>orders:write</code>.</p>
      </div>
      <table class="tbl">
        <thead><tr><th>Coffee</th><th>SKU</th><th>Price</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="muted">Company domain: <code>${escapeHtml(config.companyDomain)}</code> · Public origin: <code>${escapeHtml(config.publicOrigin)}</code></p>
    </section>
  </main>
</body>
</html>`;
}

export function renderHowThisWorksPage({ configStatus, events, sessions, config }) {
  const initialData = JSON.stringify({ events, sessions }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>How this works — Cartwise</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>
    <header class="top">
      <div>
        <h1>How this works</h1>
        <p class="muted">Live Personal Agent Protocol trace: discovery, <code>poppySession()</code> checks, decoded JWT claims, and docs links.</p>
      </div>
      <nav>
        <a href="/">Shop home</a>
        <a href="${escapeHtml(configStatus.accountConsentsHref)}" target="_blank" rel="noreferrer">Customer Authorized apps &rarr;</a>
        <a href="${DOCS.protocol}" target="_blank" rel="noreferrer">Protocol docs &rarr;</a>
      </nav>
    </header>

    ${renderConfigCard(configStatus)}

    <div class="grid-2">
      <section class="card">
        <div class="card-head">
          <div>
            <h2>Live protocol trace</h2>
            <p class="muted">Every discovery request and <code>poppySession()</code> verification appears here in real time. Raw tokens and secrets are never stored.</p>
          </div>
          <span class="pill pill-ok" id="stream-status">Live</span>
        </div>
        <div id="events-root"></div>
      </section>

      <aside class="card">
        <div>
          <h2>Observed Poppy sessions</h2>
          <p class="muted">End a Session here to test <code>session_ended</code>: the agent then starts a new Session and stays signed in. To end its access, remove the agent on the customer's <a href="${escapeHtml(configStatus.accountConsentsHref)}" target="_blank" rel="noreferrer">Authorized apps</a> page.</p>
        </div>
        <div id="sessions-root"></div>
        <div style="border-top:1px solid var(--border);padding-top:12px;">
          <p class="muted"><strong>Company domain:</strong> <code>${escapeHtml(config.companyDomain)}</code></p>
          <p class="muted"><strong>Public origin:</strong> <code>${escapeHtml(config.publicOrigin)}</code></p>
        </div>
      </aside>
    </div>
  </main>

  <script>
    const state = ${initialData};
    const eventsRoot = document.getElementById('events-root');
    const sessionsRoot = document.getElementById('sessions-root');
    const streamBadge = document.getElementById('stream-status');

    function esc(v) {
      return String(v ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
    }

    function renderEvents() {
      if (!state.events.length) {
        eventsRoot.innerHTML = '<p class="muted">No requests yet. Run the test personal agent (discover, catalog, orders) or curl <code>/.well-known/poppy.json</code> to see each verified step here.</p>';
        return;
      }
      eventsRoot.innerHTML = state.events.map((ev) => {
        const ok = ev.state === 'done';
        const statusTone = ev.status >= 400 ? 'pill-err' : 'pill-ok';
        const verifiedHtml = ev.verified
          ? '<p class="muted">Agent: <code>' + esc(ev.verified.clientName || ev.verified.clientId) + '</code> · Session: <code>#' + esc(ev.verified.session?.id) + '</code> · ' +
            (ev.verified.signedIn
              ? 'Account: <code>' + esc(ev.verified.account?.sub) + '</code> (' + esc(ev.verified.account?.tokenType || 'Bearer') + ', scopes: <code>' + esc(ev.verified.account?.scope || '') + '</code>)'
              : 'Signed out') + '</p>'
          : '';
        const tokenHtml = ev.tokens
          ? '<details><summary>Inspect decoded JWT header &amp; payload</summary><pre>' + esc(JSON.stringify(ev.tokens, null, 2)) + '</pre></details>'
          : '';
        return '<article class="step">' +
          '<div class="step-head">' +
            '<span class="pill ' + (ok ? 'pill-ok' : 'pill-err') + '">' + (ok ? 'OK' : 'Refused') + '</span>' +
            '<strong>' + esc(ev.id.replace('step_', '')) + '. ' + esc(ev.title) + '</strong>' +
            (ev.request ? '<span class="pill pill-method">' + esc(ev.request.method) + '</span><code>' + esc(ev.request.url) + '</code>' : '') +
            (ev.status !== null ? '<span class="pill ' + statusTone + '">HTTP ' + esc(ev.status) + '</span>' : '') +
          '</div>' +
          (ev.note ? '<p class="muted">' + esc(ev.note) + '</p>' : '') +
          (ev.error ? '<p style="color:var(--err)">' + esc(ev.error) + '</p>' : '') +
          verifiedHtml +
          tokenHtml +
          '<div><a href="' + esc(ev.docsHref) + '" target="_blank" rel="noreferrer">Read LumoAuth docs &rarr;</a> · <span class="muted">' + esc(ev.timestamp) + '</span></div>' +
        '</article>';
      }).join('');
    }

    function renderSessions() {
      if (!state.sessions.length) {
        sessionsRoot.innerHTML = '<p class="muted">No verified Poppy sessions observed yet.</p>';
        return;
      }
      sessionsRoot.innerHTML = state.sessions.map((s) => {
        const active = s.status === 'active';
        return '<div class="step">' +
          '<div class="step-head">' +
            '<span class="pill ' + (active ? 'pill-ok' : 'pill-err') + '">' + esc(s.status) + '</span>' +
            '<strong>' + esc(s.clientName || 'Personal Agent') + '</strong>' +
          '</div>' +
          '<p class="muted"><code>' + esc(s.clientId) + '</code></p>' +
          '<p class="muted">Session #' + esc(s.sessionId) + ' (<code>' + esc(s.sid) + '</code>)</p>' +
          '<p class="muted">' + (s.signedIn ? 'Signed in as <code>' + esc(s.accountSub) + '</code> (' + esc(s.tokenType || 'Bearer') + ')' : 'Signed out') + '</p>' +
          (active ? '<div><button type="button" class="btn btn-danger" data-end-client="' + esc(s.clientId) + '" data-end-sid="' + esc(s.sid) + '">End session in LumoAuth</button></div>' : '') +
        '</div>';
      }).join('');

      for (const btn of sessionsRoot.querySelectorAll('[data-end-sid]')) {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Ending...';
          const res = await fetch('/api/how-this-works/sessions/end', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clientId: btn.dataset.endClient, sid: btn.dataset.endSid }),
          });
          if (!res.ok) {
            btn.disabled = false;
            btn.textContent = 'End failed';
          }
        });
      }
    }

    renderEvents();
    renderSessions();

    const stream = new EventSource('/api/how-this-works/stream');
    stream.onmessage = (msg) => {
      const payload = JSON.parse(msg.data);
      if (payload.event) state.events.unshift(payload.event);
      if (payload.sessions) state.sessions = payload.sessions;
      renderEvents();
      renderSessions();
    };
    stream.onerror = () => {
      streamBadge.textContent = 'Reconnecting';
      streamBadge.className = 'pill pill-err';
    };
    stream.onopen = () => {
      streamBadge.textContent = 'Live';
      streamBadge.className = 'pill pill-ok';
    };
  </script>
</body>
</html>`;
}
