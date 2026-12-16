'use client';

import * as React from 'react';
import {
  Bot,
  Calendar,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  MessageSquare,
  Plane,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { DecodedToken } from '@/lib/claims';
import type { AccountUrls } from '@/lib/lumo';
import { HowThisWorks, type FlowStep } from './how-this-works';

interface Flight {
  id: string;
  flightNumber: string;
  carrier: string;
  origin: string;
  destination: string;
  destinationCity: string;
  day: string;
  date: string;
  departureTime: string;
  priceUsd: number;
}

interface CalendarEvent {
  title: string;
  day: string;
  date: string;
  startTime: string;
  endTime: string;
}

interface Booking {
  id: string;
  flight: Flight;
  status: 'waiting' | 'booked' | 'refused' | 'expired' | 'failed';
  message: string;
}

interface AgentState {
  capabilities?: string[];
  budget?: { tokens_used_today?: number; max_tokens_per_day?: number };
  connections?: Array<{ connectionId: string; name: string; scopes: string[] }>;
  error?: string;
}

interface ChatMessage {
  id: string;
  from: 'user' | 'assistant';
  text: string;
  events?: CalendarEvent[];
  flights?: Flight[];
  linkUrl?: string | null;
}

interface ChatAnswer {
  reply?: string;
  error?: string;
  events?: CalendarEvent[];
  flights?: Flight[];
  bookings?: Booking[];
  linkUrl?: string | null;
  steps?: FlowStep[];
}

const PROMPTS = [
  'What is in my calendar on Friday?',
  'Book flight TP-204 to Lisbon on Friday and put it in my calendar.',
  'Book flight AC-441 to Zurich on Friday.',
];

const BOOKING_TITLE: Record<Booking['status'], string> = {
  waiting: 'Waiting for you',
  booked: 'Booked',
  refused: 'Refused',
  expired: 'Expired',
  failed: 'Not booked',
};
const BOOKING_CLASS: Record<Booking['status'], string> = {
  waiting: 'pending',
  booked: 'approved',
  refused: 'denied',
  expired: 'expired',
  failed: 'denied',
};

let counter = 0;
const nextId = () => `m${(counter += 1)}`;

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({ error: `The app answered ${response.status}.` }))) as T;
}

export function ConciergeShell({
  user,
  signInClaims,
  signInError,
  urls,
}: {
  user: { name: string; email: string } | null;
  signInClaims?: DecodedToken;
  signInError?: string;
  urls: AccountUrls;
}) {
  if (!user) return <Landing signInError={signInError} />;
  return <Workspace user={user} signInClaims={signInClaims} urls={urls} />;
}

function Landing({ signInError }: { signInError?: string }) {
  return (
    <main className="cg-landing-wrap">
      <section className="cg-phone cg-landing-card">
        <div className="cg-brand">
          <span className="cg-brand-mark" aria-hidden="true">C</span>
          <div>
            <p className="cg-eyebrow">Northwind Labs</p>
            <h1>Concierge</h1>
          </div>
        </div>
        <p className="cg-lead">
          A travel assistant that works with your own calendar and your own travel account.
        </p>
        {signInError && (
          <p className="cg-inline-alert" role="alert">
            <ShieldAlert size={15} aria-hidden="true" />
            <span>
              {signInError === 'access_denied'
                ? 'You did not let Concierge use your account. Sign in again if you change your mind.'
                : `The sign-in did not work (${signInError}). Try again.`}
            </span>
          </p>
        )}
        <ul className="cg-feature-list">
          <li>
            <Link2 size={16} aria-hidden="true" />
            <span>Link your accounts once. Concierge never sees their passwords.</span>
          </li>
          <li>
            <ShieldCheck size={16} aria-hidden="true" />
            <span>Nothing is bought before you allow the flight and its price.</span>
          </li>
          <li>
            <Bot size={16} aria-hidden="true" />
            <span>Take the access back whenever you like.</span>
          </li>
        </ul>
        <a href="/api/auth/login" className="cg-btn cg-btn-primary cg-btn-full">
          <KeyRound size={16} aria-hidden="true" />
          Sign in
        </a>
      </section>
    </main>
  );
}

function Workspace({
  user,
  signInClaims,
  urls,
}: {
  user: { name: string; email: string };
  signInClaims?: DecodedToken;
  urls: AccountUrls;
}) {
  const [tab, setTab] = React.useState<'chat' | 'connections' | 'agent'>('chat');
  const [input, setInput] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [state, setState] = React.useState<AgentState | null>(null);
  const [bookings, setBookings] = React.useState<Booking[]>([]);
  const [messages, setMessages] = React.useState<ChatMessage[]>([
    {
      id: 'welcome',
      from: 'assistant',
      text: 'Hi. Tell me where you want to fly. I look at your calendar and find flights, and I buy nothing before you allow it.',
    },
  ]);
  const [steps, setSteps] = React.useState<FlowStep[]>([
    {
      id: 'sign-in',
      title: 'You signed in with LumoAuth',
      state: 'done',
      note: 'The tokens stay in an encrypted cookie that only the server can read.',
      claims: signInClaims,
      docsHref: 'https://docs.lumoauth.dev/quickstarts/nextjs',
    },
  ]);

  const addSteps = React.useCallback((more?: FlowStep[]) => {
    if (more?.length) setSteps((old) => [...old, ...more].slice(-30));
  }, []);
  const say = React.useCallback((message: Omit<ChatMessage, 'id'>) => {
    setMessages((old) => [...old, { id: nextId(), ...message }]);
  }, []);

  const loadState = React.useCallback(async () => {
    setState(await readJson<AgentState>(await fetch('/api/concierge/state', { cache: 'no-store' })));
  }, []);
  React.useEffect(() => {
    if (tab !== 'chat') void loadState();
  }, [tab, loadState]);

  // Ask for the decision while a booking waits. The agent buys the ticket after a yes.
  const waiting = bookings.find((b) => b.status === 'waiting')?.id;
  React.useEffect(() => {
    if (!waiting) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const check = async () => {
      try {
        const response = await fetch(`/api/concierge/bookings/${encodeURIComponent(waiting)}`, { method: 'POST' });
        const data = await readJson<{ booking?: Booking; error?: string; steps?: FlowStep[] }>(response);
        if (stopped) return;
        addSteps(data.steps);
        const booking = data.booking;
        if (booking && booking.status !== 'waiting') {
          setBookings((old) => old.map((b) => (b.id === booking.id ? booking : b)));
          say({ from: 'assistant', text: booking.message });
          return;
        }
        if (!booking && response.status < 500) {
          const message = data.error ?? 'The booking is gone. Ask again.';
          setBookings((old) => old.map((b) => (b.id === waiting ? { ...b, status: 'failed', message } : b)));
          say({ from: 'assistant', text: message });
          return;
        }
      } catch {
        // The app is not reachable right now. Try again below.
      }
      if (!stopped) timer = setTimeout(() => void check(), 3000);
    };
    timer = setTimeout(() => void check(), 3000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting, addSteps, say]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || sending) return;
    say({ from: 'user', text: message });
    setInput('');
    setSending(true);
    try {
      const response = await fetch('/api/concierge/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      const data = await readJson<ChatAnswer>(response);
      addSteps(data.steps);
      const added = data.bookings ?? [];
      setBookings((old) => [...added, ...old.filter((b) => !added.some((a) => a.id === b.id))].slice(0, 4));
      say({
        from: 'assistant',
        text: data.reply || data.error || 'Concierge has no answer.',
        events: data.events,
        flights: data.flights,
        linkUrl: data.linkUrl,
      });
    } catch {
      say({ from: 'assistant', text: 'The app does not answer. Try again.' });
    } finally {
      setSending(false);
    }
  }

  const used = state?.budget?.tokens_used_today ?? 0;
  const limit = state?.budget?.max_tokens_per_day;

  return (
    <div className="cg-workspace">
      <div className="cg-phone">
        <header className="cg-topbar">
          <div className="cg-brand">
            <span className="cg-brand-mark" aria-hidden="true">C</span>
            <div>
              <strong>Concierge</strong>
              <p className="cg-muted cg-tiny">{user.email || user.name}</p>
            </div>
          </div>
          <form method="post" action="/api/auth/logout">
            <button type="submit" className="cg-icon-btn" aria-label="Sign out" title="Sign out">
              <LogOut size={16} aria-hidden="true" />
            </button>
          </form>
        </header>

        <main className="cg-phone-body">
          {tab === 'chat' && (
            <section className="cg-chat" aria-label="Chat">
              {bookings.map((booking) => (
                <BookingCard key={booking.id} booking={booking} answerUrl={urls.myAgents} />
              ))}

              <div className="cg-messages" aria-live="polite">
                {messages.map((message) => (
                  <Message key={message.id} message={message} />
                ))}
                {sending && (
                  <p className="cg-muted cg-small">
                    <Loader2 size={13} className="cg-spin" aria-hidden="true" /> Concierge works on it...
                  </p>
                )}
              </div>

              <div className="cg-chips" aria-label="Examples">
                {PROMPTS.map((text) => (
                  <button key={text} type="button" className="cg-chip" disabled={sending} onClick={() => void send(text)}>
                    {text}
                  </button>
                ))}
              </div>

              <form
                className="cg-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send(input);
                }}
              >
                <input
                  type="text"
                  value={input}
                  maxLength={500}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Where do you want to go?"
                  aria-label="Message to Concierge"
                />
                <button type="submit" className="cg-btn cg-btn-primary" aria-label="Send" disabled={sending || !input.trim()}>
                  <Send size={15} aria-hidden="true" />
                </button>
              </form>
            </section>
          )}

          {tab === 'connections' && (
            <section className="cg-panel">
              <div className="cg-panel-head">
                <div>
                  <h2>Your accounts</h2>
                  <p className="cg-muted cg-small">
                    You link an account in LumoAuth and choose there which agents may use it. LumoAuth keeps the
                    long-lived token. The travel tools get a short-lived one for each call.
                  </p>
                </div>
                <button type="button" className="cg-icon-btn" onClick={() => void loadState()} aria-label="Load again">
                  <RefreshCw size={15} aria-hidden="true" />
                </button>
              </div>
              <a href={urls.connections} target="_blank" rel="noreferrer" className="cg-btn cg-btn-primary cg-btn-full">
                <Link2 size={15} aria-hidden="true" />
                Link accounts in LumoAuth
                <ExternalLink size={14} aria-hidden="true" />
              </a>
              <StateError state={state} />
              <ul className="cg-list">
                {state?.connections?.map((connection) => (
                  <li key={connection.connectionId} className="cg-list-item">
                    <div>
                      <strong>{connection.name}</strong>
                      <p className="cg-muted cg-tiny">Concierge may ask for: {connection.scopes.join(', ')}</p>
                    </div>
                  </li>
                ))}
                {state?.connections?.length === 0 && (
                  <li className="cg-list-empty">
                    <p>Your organization has no connection for Concierge yet. README.md shows how to make the two.</p>
                  </li>
                )}
              </ul>
            </section>
          )}

          {tab === 'agent' && (
            <section className="cg-panel">
              <div className="cg-panel-head">
                <div>
                  <h2>What Concierge may do</h2>
                  <p className="cg-muted cg-small">
                    LumoAuth shows you what Concierge holds for you now. There you also end its access.
                  </p>
                </div>
              </div>
              <a href={urls.myAgents} target="_blank" rel="noreferrer" className="cg-btn cg-btn-primary cg-btn-full">
                <ShieldCheck size={15} aria-hidden="true" />
                Open your agents in LumoAuth
                <ExternalLink size={14} aria-hidden="true" />
              </a>
              <StateError state={state} />
              {state?.capabilities && (
                <div className="cg-agent-card">
                  <strong>Concierge</strong>
                  <div className="cg-caps">
                    {state.capabilities.map((capability) => (
                      <code key={capability} className="cg-pill">
                        {capability}
                      </code>
                    ))}
                  </div>
                  {limit !== undefined && (
                    <div className="cg-budget">
                      <div className="cg-budget-row">
                        <span className="cg-small">Model tokens today</span>
                        <span className="cg-mono cg-tiny">
                          {used.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}
                        </span>
                      </div>
                      <div className="cg-meter">
                        <div className="cg-meter-fill" style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </main>

        <nav className="cg-bottom-nav" aria-label="Sections">
          {(
            [
              ['chat', 'Chat', MessageSquare],
              ['connections', 'Accounts', Link2],
              ['agent', 'Concierge', Bot],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              className={tab === key ? 'is-active' : ''}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => setTab(key)}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </div>

      <div className="cg-htw-col">
        <HowThisWorks steps={steps} />
      </div>
    </div>
  );
}

function StateError({ state }: { state: AgentState | null }) {
  if (!state?.error) return null;
  return (
    <p className="cg-inline-alert" role="alert">
      <ShieldAlert size={15} aria-hidden="true" />
      <span>{state.error}</span>
    </p>
  );
}

function BookingCard({ booking, answerUrl }: { booking: Booking; answerUrl: string }) {
  const { flight, status } = booking;
  const Icon = status === 'waiting' ? Loader2 : status === 'booked' ? CheckCircle2 : XCircle;
  return (
    <div className={`cg-approval-card cg-approval-${BOOKING_CLASS[status]}`} data-booking={status}>
      <div className="cg-approval-head">
        <span className="cg-approval-title">
          <Icon size={15} className={status === 'waiting' ? 'cg-spin' : ''} aria-hidden="true" />
          {BOOKING_TITLE[status]}
        </span>
        <strong className="cg-price">{flight.priceUsd} USD</strong>
      </div>
      <p className="cg-small">
        {flight.carrier} {flight.flightNumber}, {flight.origin} to {flight.destination}, {flight.day} {flight.date}{' '}
        {flight.departureTime}
      </p>
      {status === 'waiting' && (
        <a href={answerUrl} target="_blank" rel="noreferrer" className="cg-btn cg-btn-primary cg-btn-full">
          Answer in LumoAuth
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  return (
    <article className={`cg-bubble cg-bubble-${message.from}`}>
      <p>{message.text}</p>
      {message.linkUrl && (
        <a href={message.linkUrl} target="_blank" rel="noreferrer" className="cg-link-inline">
          Accounts agents can use
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      )}
      {Boolean(message.events?.length || message.flights?.length) && (
        <ul className="cg-mini-cards">
          {message.events?.map((event, index) => (
            <li key={index} className="cg-mini-card">
              <Calendar size={14} aria-hidden="true" />
              <div>
                <strong>{event.title}</strong>{' '}
                <span className="cg-muted cg-tiny">
                  {event.day} {event.date}, {event.startTime} to {event.endTime}
                </span>
              </div>
            </li>
          ))}
          {message.flights?.map((flight) => (
            <li key={flight.id} className="cg-mini-card">
              <Plane size={14} aria-hidden="true" />
              <div>
                <strong>
                  {flight.carrier} {flight.flightNumber}
                </strong>{' '}
                <span className="cg-muted cg-tiny">
                  {flight.origin} to {flight.destination}, {flight.day} {flight.date} {flight.departureTime},{' '}
                  {flight.priceUsd} USD
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
