// The console. Every value from LumoAuth goes into the page as text, never as HTML.
const $ = (id) => document.getElementById(id);

/** Builds an element: el('span', { className: 'tag' }, 'text', child) */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ''));
  return node;
}

async function api(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) ended();
  return { ok: response.ok, status: response.status, data, message: data?.message ?? `HTTP ${response.status}` };
}

const time = (value) => new Date(value).toLocaleTimeString();
let signedIn = false;
let timer = null;

function gate(title, text, { items = [], link = null } = {}) {
  clearInterval(timer);
  $('console').hidden = true;
  $('gate').hidden = false;
  $('gate-title').textContent = title;
  $('gate-text').textContent = text;
  $('gate-list').replaceChildren(...items.map((item) => el('li', {}, el('code', {}, item))));
  $('gate-link').hidden = link === null;
  $('gate-link').textContent = link ?? '';
}

function ended() {
  $('who').textContent = '';
  $('sign-out').hidden = true;
  if (signedIn) gate('Your session has ended', 'A signal from LumoAuth ended it, or it expired. Sign in again to go on.', { link: 'Sign in again' });
  else gate('Sign in', 'Watchfloor is for the security team. Your account needs the role SOC Analyst.', { link: 'Sign in with LumoAuth' });
  signedIn = false;
}

const row = (title, tag, tagClass, ...lines) =>
  el('li', {},
    el('div', { className: 'line' }, el('strong', {}, title), tag ? el('span', { className: `tag ${tagClass ?? ''}` }, tag) : null),
    ...lines.filter(Boolean).map((line) => el('div', { className: 'muted' }, line)));

function fill(id, rows, empty) {
  $(id).replaceChildren(...(rows.length ? rows : [el('li', { className: 'muted' }, empty)]));
}

const openSteps = new Set();
function renderSteps(steps) {
  fill('steps', steps.map((step) => {
    const id = step.at + step.title;
    const node = row(step.title, String(step.status), step.ok ? 'good' : 'bad', step.request, step.note);
    if (step.claims) {
      const details = el('details', { open: openSteps.has(id) }, el('summary', {}, 'Claims of the token'), el('pre', {}, JSON.stringify(step.claims, null, 2)));
      details.addEventListener('toggle', () => (details.open ? openSteps.add(id) : openSteps.delete(id)));
      node.append(details);
    }
    node.append(el('a', { href: step.docs, target: '_blank', rel: 'noreferrer' }, 'Docs'));
    return node;
  }), 'Nothing has happened yet.');
}

async function refresh() {
  const { ok, data } = await api('/api/events');
  if (!ok) return;
  $('agent-name').textContent = data.agent.name ?? data.agent.id;
  $('agent-status').textContent = data.agent.status;
  $('agent-status').className = `tag ${data.agent.status === 'active' ? 'good' : 'bad'}`;
  fill('webhooks', data.webhooks.map((w) =>
    row(w.event, w.severity ?? w.verified, ['high', 'critical'].includes(w.severity) ? 'bad' : 'good', w.subject, w.message, `${time(w.at)}, checked by ${w.verified}`)),
  'No webhook yet.');
  fill('signals-in', data.signalsIn.map((s) => row(s.subject, String(s.status), s.error ? 'bad' : 'good', s.error, time(s.at))), 'No signal sent yet.');
  fill('signals-out', data.signalsOut.map((s) => row(s.type, 'verified', 'good', s.subject, s.reason, s.effect, time(s.at))), 'No signal yet.');
  fill('siem', data.siem.map((r) => row(r.eventType, r.source, '', r.message, [time(r.time), r.actor, r.sourceIp].filter(Boolean).join(', '))), 'No audit event yet. Add a log sink in the portal.');
  renderSteps(data.steps);
}

async function start() {
  const me = await api('/api/me');
  if (me.status === 401) return;
  if (me.status === 503) {
    return gate('Finish the setup', 'These settings have no value in .env. Run npm run seed, copy the values that it prints, and start the receiver again.', { items: me.data.missing });
  }
  $('sign-out').hidden = false;
  if (me.status === 403) return gate('Your account cannot use Watchfloor', `${me.message} An administrator can give you the role SOC Analyst.`);
  if (!me.ok) return gate('Watchfloor has a problem', me.message);

  signedIn = true;
  $('gate').hidden = true;
  $('console').hidden = false;
  $('org').textContent = me.data.orgId;
  $('who').textContent = me.data.user.email;
  $('email').value ||= me.data.analystEmail;
  const missing = me.data.optional.filter((item) => !item.present).map((item) => item.name);
  $('setup').hidden = missing.length === 0;
  if (missing.length) {
    $('setup').replaceChildren(
      `Not set in .env yet: ${missing.join(', ')}. Pages in the portal: `,
      ...Object.entries(me.data.portal).flatMap(([label, href]) => [el('a', { href, target: '_blank', rel: 'noreferrer' }, label), ' ']));
  }
  await refresh();
  clearInterval(timer);
  timer = setInterval(refresh, 5000);
}

async function act(action) {
  $('agent-answer').textContent = 'Working…';
  const answer = await api(`/api/agent/${action}`, {});
  $('agent-answer').textContent = answer.ok ? `The agent is ${answer.data.status} now.` : answer.message;
  if (answer.status !== 401) await refresh();
}
$('suspend').addEventListener('click', () => act('suspend'));
$('enable').addEventListener('click', () => act('enable'));

$('signal').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('email').value.trim();
  $('signal-answer').textContent = 'Sending…';
  const answer = await api('/api/signal', { email });
  $('signal-answer').textContent = answer.ok ? `LumoAuth accepted the signal about ${email}.` : answer.message;
  if (answer.status !== 401) await refresh();
});

$('load-audit').addEventListener('click', async () => {
  const answer = await api('/api/audit-logs');
  fill('audit', answer.ok
    ? answer.data.entries.map((entry) => row(entry.eventType, entry.status, entry.status === 'failure' ? 'bad' : 'good', entry.message, entry.createdAt && time(entry.createdAt)))
    : [], answer.ok ? 'The audit log is empty.' : answer.message);
});

start();
