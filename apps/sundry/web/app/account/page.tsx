'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ExternalLink,
  Fingerprint,
  Package,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Webhook,
} from 'lucide-react';
import { useAuth } from '@lumoauth/nextjs';
import { formatMoney } from '@/lib/catalog';
import { useShop } from '@/app/providers';
import { HowThisWorks } from '@/components/HowThisWorks';

interface ProfileResponse {
  user: {
    sub: string | null;
    email: string | null;
    name: string | null;
    emailVerified: boolean;
  };
  attributes: Record<string, unknown>;
  attributesStatus: number;
  profile: {
    fullName: string | null;
    phoneNumber: string | null;
    nextStep: string;
  };
  links: {
    accountSecurity: string;
    auditLogs: string;
    adaptiveAuth: string;
    captcha: string;
    webhooks: string;
  };
  webhooks: Array<{
    deliveryId: string;
    event: string;
    verifiedMode: string;
    receivedAt: string;
  }>;
  crmEvents: Array<{
    id: string;
    sourceEvent: string;
    destination: string;
    forwardedStatus: string;
    recordedAt: string;
    payload: { type: string; user_id: string; email?: string | null; method?: string | null };
  }>;
  token?: string;
}

interface OrderRecord {
  id: string;
  email: string;
  status: string;
  totalCents: number;
  createdAt: string;
  linkedAt: string | null;
  items: Array<{ sku: string; name: string; quantity: number; lineTotalCents: number }>;
}

const DOCS_PROFILING = 'https://docs.lumoauth.dev/user-guide/user-management/progressive-profiling';
const DOCS_PASSKEYS = 'https://docs.lumoauth.dev/user-guide/authentication/passkeys';
const DOCS_WEBHOOKS = 'https://docs.lumoauth.dev/user-guide/integrations/webhooks';
const DOCS_ADAPTIVE = 'https://docs.lumoauth.dev/user-guide/authentication/adaptive-mfa';

export default function AccountPage() {
  const { isSignedIn, isLoaded, signOut } = useAuth();
  const { steps, recordStep, clearSteps } = useShop();

  const [profile, setProfile] = React.useState<ProfileResponse | null>(null);
  const [orders, setOrders] = React.useState<OrderRecord[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadAccountData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profRes, ordRes] = await Promise.all([
        fetch('/api/profile', { cache: 'no-store' }),
        fetch('/api/orders', { cache: 'no-store' }),
      ]);

      if (profRes.ok) {
        const profData = (await profRes.json()) as ProfileResponse;
        setProfile(profData);
        recordStep({
          id: 'abac-my-attributes',
          title: 'Read progressive-profiling traits from LumoAuth',
          state: profData.attributesStatus === 200 ? 'done' : 'failed',
          request: { method: 'GET', url: '/orgs/<org>/api/v1/abac/my-attributes' },
          status: profData.attributesStatus,
          note: `self_full_name=${profData.profile.fullName ?? 'not asked yet'}, self_phone_number=${profData.profile.phoneNumber ?? 'not asked yet'}. Self-reported traits carry the self_ prefix and are never used for access control.`,
          token: profData.token,
          docsHref: DOCS_PROFILING,
        });
      }

      if (ordRes.ok) {
        const ordData = (await ordRes.json()) as {
          orders: OrderRecord[];
          verificationMethod?: string;
          token?: string;
        };
        setOrders(ordData.orders ?? []);
        recordStep({
          id: 'list-orders',
          title: `Fetched ${ordData.orders?.length ?? 0} linked order(s) from Orders API`,
          state: 'done',
          request: { method: 'GET', url: '/orders' },
          status: ordRes.status,
          note: `Express Orders API verified the Bearer token (${ordData.verificationMethod ?? 'userinfo'}) and matched orders to sub.`,
          token: ordData.token,
          docsHref: DOCS_WEBHOOKS,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load account.');
    } finally {
      setLoading(false);
    }
  }, [recordStep]);

  React.useEffect(() => {
    if (isLoaded && isSignedIn) {
      void loadAccountData();
    }
  }, [isLoaded, isSignedIn, loadAccountData]);

  if (!isLoaded) {
    return (
      <div className="sn-shell">
        <div className="sn-main">
          <p className="sn-muted">Loading session...</p>
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="sn-shell">
        <div className="sn-main">
          <section className="sn-card">
            <h1>Your Sundry account</h1>
            <p className="sn-muted">
              Sign in to view your orders, see the profile traits that LumoAuth collected across
              visits, enroll a passkey, and inspect forwarded marketing webhooks.
            </p>
            <div className="sn-card-actions">
              <a href="/api/auth/login?return_to=/account" className="sn-btn sn-btn-primary">
                Sign in with LumoAuth
              </a>
              <Link href="/checkout" className="sn-btn sn-btn-outline">
                Email-first checkout
              </Link>
            </div>
          </section>
        </div>
        <div className="sn-aside">
          <HowThisWorks steps={steps} onClear={clearSteps} />
        </div>
      </div>
    );
  }

  return (
    <div className="sn-shell">
      <div className="sn-main">
        <section className="sn-page-head sn-row-between">
          <div>
            <h1>Account</h1>
            <p className="sn-muted">
              Signed in as <strong>{profile?.user.email ?? 'shopper'}</strong>
            </p>
          </div>
          <button
            type="button"
            className="sn-btn sn-btn-outline sn-btn-sm"
            disabled={loading}
            onClick={() => void loadAccountData()}
          >
            <RefreshCw size={14} className={loading ? 'sn-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        </section>

        {error && <p className="sn-alert-error">{error}</p>}

        {/* Progressive profiling traits */}
        <section className="sn-card">
          <header className="sn-card-head">
            <h2 className="sn-icon-heading">
              <UserCheck size={17} aria-hidden="true" />
              Progressive profiling traits
            </h2>
            <a
              href={DOCS_PROFILING}
              target="_blank"
              rel="noreferrer"
              className="sn-link-inline sn-muted"
            >
              Docs
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </header>

          <dl className="sn-kv-grid">
            <div>
              <dt>
                Full name (2nd sign-in · <code>self_full_name</code>)
              </dt>
              <dd>{profile?.profile.fullName ?? <span className="sn-muted">Not asked yet</span>}</dd>
            </div>
            <div>
              <dt>
                Phone number (3rd sign-in · <code>self_phone_number</code>)
              </dt>
              <dd>
                {profile?.profile.phoneNumber ?? <span className="sn-muted">Not asked yet</span>}
              </dd>
            </div>
          </dl>

          <p className="sn-muted sn-small">{profile?.profile.nextStep}</p>
          <div className="sn-card-actions">
            <button
              type="button"
              className="sn-btn sn-btn-outline sn-btn-sm"
              onClick={() => signOut({ afterSignOutUrl: '/checkout' })}
            >
              Sign out to trigger next sign-in milestone
            </button>
          </div>
        </section>

        {/* Passkey upgrade + Adaptive MFA */}
        <section className="sn-card sn-passkey-card">
          <div className="sn-passkey-nudge">
            <Fingerprint size={20} aria-hidden="true" />
            <div>
              <h2>Upgrade to a passkey</h2>
              <p className="sn-muted sn-small">
                Passkeys live on your LumoAuth domain so future visits skip magic-link emails and
                satisfy both factors under the risk-based MFA policy.
              </p>
            </div>
            {profile?.links.accountSecurity && (
              <a
                href={profile.links.accountSecurity}
                target="_blank"
                rel="noreferrer"
                className="sn-btn sn-btn-primary sn-btn-sm"
                onClick={() =>
                  recordStep({
                    id: 'open-passkey-enrollment',
                    title: 'Open LumoAuth self-service security page to enroll a passkey',
                    state: 'done',
                    request: { method: 'GET', url: profile.links.accountSecurity },
                    docsHref: DOCS_PASSKEYS,
                  })
                }
              >
                Manage passkeys
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            )}
          </div>

          <div className="sn-adaptive-bar">
            <ShieldCheck size={16} aria-hidden="true" />
            <span className="sn-muted sn-small">
              Adaptive MFA asks for an email verification code only on elevated-risk sign-ins (such
              as a new country or device).
            </span>
            {profile?.links.auditLogs && (
              <a
                href={profile.links.auditLogs}
                target="_blank"
                rel="noreferrer"
                className="sn-link-inline"
                onClick={() =>
                  recordStep({
                    id: 'inspect-adaptive-logs',
                    title: 'Inspect adaptive_auth.decision rows in LumoAuth Audit Logs',
                    state: 'done',
                    request: { method: 'GET', url: profile.links.auditLogs },
                    docsHref: DOCS_ADAPTIVE,
                  })
                }
              >
                Audit logs
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
          </div>
        </section>

        {/* Linked orders */}
        <section className="sn-card">
          <header className="sn-card-head">
            <h2 className="sn-icon-heading">
              <Package size={17} aria-hidden="true" />
              Your orders ({orders.length})
            </h2>
            <Link href="/" className="sn-link-inline">
              Shop again
            </Link>
          </header>

          {orders.length === 0 ? (
            <p className="sn-muted sn-small">
              No orders linked to this account yet. Check out from the storefront to create one.
            </p>
          ) : (
            <ul className="sn-order-list">
              {orders.map((order) => (
                <li key={order.id} className="sn-order-row">
                  <div>
                    <strong>{order.id}</strong>{' '}
                    <span className="sn-pill">{order.status}</span>
                    <p className="sn-muted sn-small">
                      {order.items.map((item) => `${item.name} × ${item.quantity}`).join(', ')}
                    </p>
                  </div>
                  <strong>{formatMoney(order.totalCents)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Webhook & CRM forwarding feed */}
        <section className="sn-card">
          <header className="sn-card-head">
            <h2 className="sn-icon-heading">
              <Webhook size={17} aria-hidden="true" />
              Marketing &amp; CRM events ({profile?.crmEvents.length ?? 0})
            </h2>
            {profile?.links.webhooks && (
              <a
                href={profile.links.webhooks}
                target="_blank"
                rel="noreferrer"
                className="sn-link-inline sn-muted"
              >
                Webhooks portal
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
          </header>

          {!profile?.crmEvents.length ? (
            <p className="sn-muted sn-small">
              No webhook events received yet. Forward events locally with{' '}
              <code>
                lumo tunnel --forward http://localhost:4100/webhooks/lumoauth --events
                user.created,user.login
              </code>
              .
            </p>
          ) : (
            <ul className="sn-order-list">
              {profile.crmEvents.slice(0, 8).map((ev) => (
                <li key={ev.id} className="sn-order-row">
                  <div>
                    <code>{ev.sourceEvent}</code> → <strong>{ev.payload.type}</strong>
                    <p className="sn-muted sn-small">
                      user <code>{ev.payload.user_id}</code> · {ev.destination} ({ev.forwardedStatus})
                    </p>
                  </div>
                  <span className="sn-muted sn-small">
                    {new Date(ev.recordedAt).toLocaleTimeString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="sn-aside">
        <HowThisWorks steps={steps} onClear={clearSteps} />
      </div>
    </div>
  );
}
