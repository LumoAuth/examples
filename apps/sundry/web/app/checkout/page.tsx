'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Mail,
  ShieldAlert,
  ShoppingBag,
} from 'lucide-react';
import { useAuth, useEmailFirst, useMagicLink, useUser } from '@lumoauth/nextjs';
import { CATALOG, formatMoney } from '@/lib/catalog';
import { useShop } from '@/app/providers';
import { HowThisWorks } from '@/components/HowThisWorks';

interface ClaimedOrder {
  id: string;
  email: string;
  customerId: string | null;
  status: string;
  totalCents: number;
  items: Array<{ sku: string; name: string; quantity: number; lineTotalCents: number }>;
  createdAt: string;
  linkedAt: string | null;
}

const DOCS_MAGIC = 'https://docs.lumoauth.dev/user-guide/authentication/magic-link';
const DOCS_SOCIAL = 'https://docs.lumoauth.dev/user-guide/authentication/social-login';
const DOCS_BOT = 'https://docs.lumoauth.dev/integrations/risk-and-bot-protection';
const DOCS_PASSKEYS = 'https://docs.lumoauth.dev/user-guide/authentication/passkeys';

export default function CheckoutPage() {
  const { isSignedIn, isLoaded } = useAuth();
  const user = useUser();
  const { checkEmail, result: methods, isLoading: checkingEmail, reset: resetEmailFirst } =
    useEmailFirst();
  const {
    sendMagicLink,
    isLoading: sendingLink,
    isSent,
    error: magicLinkError,
    errorCode: magicLinkErrorCode,
    reset: resetMagicLink,
  } = useMagicLink();

  const {
    items,
    subtotalCents,
    addItem,
    clearBasket,
    pendingOrder,
    setPendingOrder,
    steps,
    recordStep,
    clearSteps,
  } = useShop();

  const [email, setEmail] = React.useState('');
  const [checkoutError, setCheckoutError] = React.useState<string | null>(null);
  const [claimedOrder, setClaimedOrder] = React.useState<ClaimedOrder | null>(null);
  const [claiming, setClaiming] = React.useState(false);
  const requestedClaim = React.useRef<string | null>(null);
  const [accountSecurityUrl, setAccountSecurityUrl] = React.useState<string | null>(null);

  const orgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID || '<org>';
  const lumoDomain = (process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN || 'https://app.lumoauth.dev').replace(
    /\/+$/,
    '',
  );

  React.useEffect(() => {
    fetch('/api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.links?.accountSecurity) setAccountSecurityUrl(data.links.accountSecurity);
      })
      .catch(() => {});
  }, []);

  // Automatically claim a guest order once the shopper returns signed in.
  React.useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const params =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const claimIdFromUrl = params?.get('claim') || null;
    const targetOrderId = claimIdFromUrl || pendingOrder?.orderId || null;
    // One request for each order, also when this effect runs again.
    if (!targetOrderId || requestedClaim.current === targetOrderId) return;
    requestedClaim.current = targetOrderId;

    setClaiming(true);
    setCheckoutError(null);

    recordStep({
      id: 'claim-order',
      title: `Link guest order ${targetOrderId} to your customer account`,
      state: 'active',
      request: { method: 'POST', url: `/api/orders/claim` },
      note: 'Next.js reads your sealed httpOnly session cookie and forwards the Bearer token to the Express Orders API.',
      docsHref: DOCS_MAGIC,
    });

    fetch('/api/orders/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: targetOrderId,
        guestClaimToken: pendingOrder?.guestClaimToken ?? '',
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        // The next order of this page must not meet the old address or the old order.
        window.history.replaceState(null, '', '/checkout');
        if (res.ok || res.status === 403 || res.status === 404) setPendingOrder(null);
        if (!res.ok) {
          setCheckoutError(data.message || data.error || 'Could not claim guest order.');
          recordStep({
            id: 'claim-order',
            title: `Could not link guest order ${targetOrderId}`,
            state: 'failed',
            request: { method: 'POST', url: '/api/orders/claim' },
            status: res.status,
            error: data.message || data.error,
            docsHref: DOCS_MAGIC,
          });
          return;
        }
        setClaimedOrder(data.order);
        clearBasket();
        recordStep({
          id: 'claim-order',
          title: `Linked order ${data.order.id} to customer ${data.order.customerId}`,
          state: 'done',
          request: { method: 'POST', url: `/orders/${data.order.id}/claim` },
          status: res.status,
          note: `Orders API verified the Bearer token via LumoAuth (${data.verificationMethod}) and attached the order.`,
          tokenClaims: data.tokenClaims,
          docsHref: DOCS_MAGIC,
        });
      })
      .catch((err) => {
        setCheckoutError(err instanceof Error ? err.message : 'Network error claiming order.');
      })
      .finally(() => {
        setClaiming(false);
      });
  }, [isLoaded, isSignedIn, pendingOrder, setPendingOrder, clearBasket, recordStep]);

  async function handleEmailCheck(event: React.FormEvent) {
    event.preventDefault();
    setCheckoutError(null);
    const trimmed = email.trim();
    if (!trimmed) return;

    const url = `${lumoDomain}/orgs/${orgId}/api/v1/oauth/check-email`;
    recordStep({
      id: 'check-email',
      title: 'Check which sign-in methods the shop offers',
      state: 'active',
      request: { method: 'POST', url },
      docsHref: DOCS_MAGIC,
    });

    const discovered = await checkEmail(trimmed);
    if (!discovered.exists) {
      recordStep({
        id: 'check-email',
        title: 'Email-first check unavailable — falling back to hosted sign-in',
        state: 'failed',
        request: { method: 'POST', url },
        error: 'Origin not allowed or LumoAuth unreachable. Check Browser CORS origins.',
        docsHref: DOCS_MAGIC,
      });
      window.location.href = `/api/auth/login?return_to=/checkout&login_hint=${encodeURIComponent(trimmed)}`;
      return;
    }

    recordStep({
      id: 'check-email',
      title: 'Received uniform organization sign-in methods',
      state: 'done',
      request: { method: 'POST', url },
      status: 200,
      note: `magicLink=${discovered.magicLinkEnabled}, passkey=${discovered.passkeyEnabled}, password=${discovered.passwordEnabled}. Same answer for every address to prevent enumeration.`,
      docsHref: DOCS_MAGIC,
    });
  }

  async function handleMagicLinkCheckout() {
    setCheckoutError(null);
    const trimmed = email.trim().toLowerCase();
    const basketToOrder = items.length > 0 ? items : [{ sku: 'kettle-gooseneck', quantity: 1 }];

    // Step 1: Create the guest order in the Express Orders API and ensure a LumoAuth account exists.
    recordStep({
      id: 'guest-order',
      title: 'Create pending guest order in Orders API',
      state: 'active',
      request: { method: 'POST', url: '/api/orders/guest' },
      docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
    });

    const orderRes = await fetch('/api/orders/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: trimmed, items: basketToOrder }),
    });
    const orderPayload = await orderRes.json();
    if (!orderRes.ok) {
      setCheckoutError(orderPayload.message || orderPayload.error || 'Could not create order.');
      recordStep({
        id: 'guest-order',
        title: 'Guest order creation failed',
        state: 'failed',
        request: { method: 'POST', url: '/api/orders/guest' },
        status: orderRes.status,
        error: orderPayload.message || orderPayload.error,
      });
      return;
    }

    const order = orderPayload.order;
    setPendingOrder({
      orderId: order.id,
      email: order.email,
      guestClaimToken: orderPayload.guestClaimToken,
      totalCents: order.totalCents,
      createdAt: order.createdAt,
    });

    recordStep({
      id: 'guest-order',
      title: `Created pending order ${order.id}`,
      state: 'done',
      request: { method: 'POST', url: '/api/orders/guest' },
      status: orderRes.status,
      note: orderPayload.accountReady
        ? 'Guest order stored and passwordless LumoAuth account ensured (first-time shoppers emit a user.created webhook).'
        : 'Guest order stored. Set LUMOAUTH_API_KEY in .env to auto-provision new shopper accounts.',
      docsHref: 'https://docs.lumoauth.dev/user-guide/integrations/webhooks',
    });

    // Step 2: Request the custom-branded magic link from LumoAuth.
    const returnTo = `${window.location.origin}/api/auth/login?return_to=${encodeURIComponent(
      `/checkout?claim=${order.id}`,
    )}`;
    const magicUrl = `${lumoDomain}/orgs/${orgId}/api/v1/oauth/magic-link`;

    recordStep({
      id: 'send-magic-link',
      title: 'Request Sundry-branded magic link from LumoAuth',
      state: 'active',
      request: { method: 'POST', url: magicUrl },
      docsHref: DOCS_MAGIC,
    });

    await sendMagicLink(trimmed, returnTo);
  }

  // Reflect useMagicLink outcome in HowThisWorks once it settles.
  React.useEffect(() => {
    const magicUrl = `${lumoDomain}/orgs/${orgId}/api/v1/oauth/magic-link`;
    if (isSent) {
      recordStep({
        id: 'send-magic-link',
        title: 'LumoAuth accepted the magic-link request',
        state: 'done',
        request: { method: 'POST', url: magicUrl },
        status: 200,
        note: 'Response is always {"status":"sent"}. Opening the link confirms on LumoAuth, runs adaptive MFA or progressive profiling if due, and returns to /api/auth/login.',
        docsHref: DOCS_MAGIC,
      });
    } else if (magicLinkError) {
      recordStep({
        id: 'send-magic-link',
        title: 'Magic-link request refused by LumoAuth',
        state: 'failed',
        request: { method: 'POST', url: magicUrl },
        status: magicLinkErrorCode === 'rate_limited' ? 429 : 400,
        error: `${magicLinkErrorCode ?? 'error'}: ${magicLinkError}`,
        docsHref:
          magicLinkErrorCode === 'captcha_required' || magicLinkErrorCode === 'captcha_failed'
            ? DOCS_BOT
            : DOCS_MAGIC,
      });
    }
  }, [isSent, magicLinkError, magicLinkErrorCode, lumoDomain, orgId, recordStep]);

  async function handleSignedInOrderPlace() {
    if (!user?.email) return;
    setCheckoutError(null);
    const basketToOrder = items.length > 0 ? items : [{ sku: 'kettle-gooseneck', quantity: 1 }];

    const guestRes = await fetch('/api/orders/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, items: basketToOrder }),
    });
    const guestPayload = await guestRes.json();
    if (!guestRes.ok) {
      setCheckoutError(guestPayload.message || 'Could not place order.');
      return;
    }
    setPendingOrder({
      orderId: guestPayload.order.id,
      email: guestPayload.order.email,
      guestClaimToken: guestPayload.guestClaimToken,
      totalCents: guestPayload.order.totalCents,
      createdAt: guestPayload.order.createdAt,
    });
  }

  return (
    <div className="sn-shell">
      <div className="sn-main">
        <section className="sn-page-head">
          <h1>Checkout</h1>
          <p className="sn-muted">
            Sign in with a single-use email link, Google, or a passkey — no registration form.
          </p>
        </section>

        {/* Basket summary card */}
        <section className="sn-card">
          <header className="sn-card-head">
            <h2>Your basket</h2>
            <Link href="/" className="sn-link-inline">
              Continue shopping
            </Link>
          </header>

          {items.length === 0 && !claimedOrder && !pendingOrder ? (
            <div className="sn-empty-row">
              <p className="sn-muted sn-small">Your basket is currently empty.</p>
              <button
                type="button"
                className="sn-btn sn-btn-outline sn-btn-sm"
                onClick={() => addItem('kettle-gooseneck')}
              >
                <ShoppingBag size={14} aria-hidden="true" />
                Add Electric Kettle ($89.00)
              </button>
            </div>
          ) : (
            <ul className="sn-line-items">
              {items.map((entry) => {
                const product = CATALOG.find((p) => p.sku === entry.sku);
                if (!product) return null;
                return (
                  <li key={entry.sku} className="sn-line-row">
                    <span>
                      {product.name} × {entry.quantity}
                    </span>
                    <strong>{formatMoney(product.priceCents * entry.quantity)}</strong>
                  </li>
                );
              })}
              {items.length > 0 && (
                <li className="sn-line-row sn-line-total">
                  <span>Total</span>
                  <strong>{formatMoney(subtotalCents)}</strong>
                </li>
              )}
            </ul>
          )}
        </section>

        {/* Order claimed confirmation + passkey upgrade prompt */}
        {claimedOrder && (
          <section className="sn-card sn-success-card" aria-live="polite">
            <div className="sn-success-head">
              <CheckCircle2 size={20} aria-hidden="true" />
              <div>
                <h2>Order {claimedOrder.id} is yours</h2>
                <p className="sn-muted sn-small">
                  Linked to <code>{claimedOrder.email}</code> ({formatMoney(claimedOrder.totalCents)}).
                </p>
              </div>
            </div>

            <div className="sn-passkey-nudge">
              <Fingerprint size={18} aria-hidden="true" />
              <div>
                <strong>Skip the email link next time with a passkey</strong>
                <p className="sn-muted sn-small">
                  Add a passkey on LumoAuth&apos;s security page so return visits sign in with Face
                  ID, Touch ID, or a security key.
                </p>
              </div>
              {accountSecurityUrl && (
                <a
                  href={accountSecurityUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="sn-btn sn-btn-primary sn-btn-sm"
                >
                  Add a passkey
                </a>
              )}
            </div>

            <div className="sn-card-actions">
              <Link href="/account" className="sn-btn sn-btn-outline">
                View orders &amp; profile traits
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </section>
        )}

        {/* Signed-in instant checkout */}
        {isSignedIn && !claimedOrder && (
          <section className="sn-card">
            <h2>Signed in as {user?.email}</h2>
            <p className="sn-muted sn-small">
              {claiming
                ? 'Linking your pending guest order...'
                : 'Your LumoAuth session is active. Place your order in one click.'}
            </p>
            {checkoutError && <p className="sn-alert-error">{checkoutError}</p>}
            <div className="sn-card-actions">
              <button
                type="button"
                className="sn-btn sn-btn-primary"
                disabled={claiming}
                onClick={handleSignedInOrderPlace}
              >
                Place order ({formatMoney(subtotalCents || 8900)})
              </button>
              <Link href="/account" className="sn-btn sn-btn-outline">
                Open account
              </Link>
            </div>
          </section>
        )}

        {/* Signed-out email-first checkout card */}
        {!isSignedIn && (
          <section className="sn-card sn-auth-card">
            <h2>Email-first checkout</h2>

            {isSent ? (
              <div className="sn-sent-box" role="status">
                <Mail size={20} aria-hidden="true" />
                <div>
                  <strong>Check your inbox</strong>
                  <p className="sn-muted sn-small">
                    If <code>{email}</code> can sign in here, a single-use Sundry link is on its way.
                    Open it and confirm on LumoAuth to claim order{' '}
                    <code>{pendingOrder?.orderId}</code>.
                  </p>
                </div>
                <button
                  type="button"
                  className="sn-btn sn-btn-outline sn-btn-sm"
                  onClick={() => {
                    resetMagicLink();
                    resetEmailFirst();
                  }}
                >
                  Use another email
                </button>
              </div>
            ) : !methods?.exists ? (
              <form onSubmit={handleEmailCheck} className="sn-form">
                <label className="sn-label">
                  Email address
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="maya.chen@example.com"
                    className="sn-input"
                  />
                </label>
                <button type="submit" className="sn-btn sn-btn-primary" disabled={checkingEmail}>
                  {checkingEmail ? 'Checking methods...' : 'Continue with email'}
                </button>
              </form>
            ) : (
              <div className="sn-methods-box">
                <p className="sn-small">
                  Checking out as <strong>{email}</strong>
                </p>
                <p className="sn-muted sn-small">
                  Methods enabled on this organization: magic link{' '}
                  <code>{methods.magicLinkEnabled ? 'on' : 'off'}</code>, passkey{' '}
                  <code>{methods.passkeyEnabled ? 'on' : 'off'}</code>, password{' '}
                  <code>{methods.passwordEnabled ? 'on' : 'off'}</code>.
                </p>

                {(magicLinkErrorCode === 'captcha_required' ||
                  magicLinkErrorCode === 'captcha_failed') && (
                  <p className="sn-small">
                    The shop asks for a security check first.{' '}
                    <a
                      href={`/api/auth/login?return_to=/checkout&login_hint=${encodeURIComponent(email)}`}
                      className="sn-link-inline"
                    >
                      Continue on the sign-in page
                    </a>
                    . It shows the check, and your order {pendingOrder?.orderId} waits for you here.
                  </p>
                )}

                <div className="sn-method-actions">
                  {methods.magicLinkEnabled && (
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      disabled={sendingLink}
                      onClick={handleMagicLinkCheckout}
                    >
                      <Mail size={15} aria-hidden="true" />
                      {sendingLink
                        ? 'Sending sign-in link...'
                        : 'Place order & email sign-in link'}
                    </button>
                  )}

                  {(methods.passkeyEnabled || methods.passwordEnabled) && (
                    <a
                      href={`/api/auth/login?return_to=/checkout&login_hint=${encodeURIComponent(email)}`}
                      className="sn-btn sn-btn-outline"
                      onClick={() =>
                        recordStep({
                          id: 'hosted-passkey',
                          title: 'Redirect to LumoAuth hosted sign-in for passkey or password',
                          state: 'done',
                          request: { method: 'GET', url: '/api/auth/login' },
                          docsHref: DOCS_PASSKEYS,
                        })
                      }
                    >
                      <KeyRound size={15} aria-hidden="true" />
                      Use a passkey or password
                    </a>
                  )}

                  <button
                    type="button"
                    className="sn-link-inline sn-muted"
                    onClick={() => {
                      resetEmailFirst();
                      resetMagicLink();
                    }}
                  >
                    Change email address
                  </button>
                </div>

                {(magicLinkError || checkoutError) && (
                  <p className="sn-alert-error" role="alert">
                    <ShieldAlert size={15} aria-hidden="true" />
                    <span>
                      {magicLinkErrorCode ? `${magicLinkErrorCode}: ` : ''}
                      {magicLinkError || checkoutError}
                    </span>
                  </p>
                )}
              </div>
            )}

            <div className="sn-divider">
              <span>or</span>
            </div>

            <div className="sn-social-row">
              <a
                href="/api/auth/login?provider=google&return_to=/checkout"
                className="sn-btn sn-btn-outline"
                onClick={() =>
                  recordStep({
                    id: 'social-google',
                    title: 'Redirect directly to Google via LumoAuth ?provider=google',
                    state: 'done',
                    request: { method: 'GET', url: '/api/auth/login?provider=google' },
                    note: 'If Google is not enabled yet, LumoAuth opens the branded hosted sign-in page instead.',
                    docsHref: DOCS_SOCIAL,
                  })
                }
              >
                Continue with Google
              </a>
              <a href="/api/auth/login?return_to=/checkout" className="sn-btn sn-btn-ghost">
                Hosted sign-in page
              </a>
            </div>
          </section>
        )}
      </div>

      <div className="sn-aside">
        <HowThisWorks steps={steps} onClear={clearSteps} />
      </div>
    </div>
  );
}
