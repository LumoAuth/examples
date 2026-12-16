/**
 * Runs the real @lumoauth/react components on a page that has no LumoAuth
 * organization behind it.
 *
 * The components need a <LumoAuthProvider>. The package does not export its
 * context, so a preview cannot hand the components a made-up auth state.
 * This file gives them the real provider and answers its requests locally:
 *
 * 1. The provider points at PREVIEW_ORIGIN, a host that does not exist
 *    (.invalid is reserved for that, RFC 2606).
 * 2. window.fetch is wrapped once. A request to PREVIEW_ORIGIN gets a sample
 *    answer (the signed-in user, a permission decision). Every other request
 *    goes to the network unchanged.
 * 3. A navigation to PREVIEW_ORIGIN (the redirect to the hosted sign-in page)
 *    is cancelled, and the frame says what would have happened. A click on a
 *    link of a card, which would open a page of the reader's own app, is
 *    stopped in the same way.
 * 4. For a signed-in preview, a token store that already holds a token makes
 *    the provider start in the signed-in state.
 *
 * Nothing here is part of the SDK, and no page shows this file as code that
 * a reader should copy. A reader's app passes its own domain, organization
 * and client ID to <LumoAuthProvider>.
 */
import React, {useEffect, useMemo} from 'react';
import {LumoAuthProvider} from '@lumoauth/react';

export const PREVIEW_ORIGIN = 'https://preview.lumoauth.invalid';
export const PREVIEW_ORG = 'acme-corp';
export const PREVIEW_EVENT = 'lumo-preview-note';

/** The person every signed-in preview shows. Fictional. */
export const SAMPLE_USER = {
  sub: '019f2c41-d7a9-7c0e-95b1-6f00137973d2',
  email: 'maya.chen@example.com',
  email_verified: true,
  name: 'Maya Chen',
  given_name: 'Maya',
  family_name: 'Chen',
  roles: ['ROLE_USER', 'ROLE_TENANT_ROLE_EDITOR'],
};

/** What the sample person may do. Pages that show a check name these. */
export const SAMPLE_GRANTS = {
  permissions: ['documents.read', 'documents.edit', 'reports.view'],
  relations: ['viewer', 'editor'],
  abacActions: ['read'],
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function note(message) {
  window.dispatchEvent(new CustomEvent(PREVIEW_EVENT, {detail: message}));
}

function readBody(init) {
  try {
    return typeof init?.body === 'string' ? JSON.parse(init.body) : {};
  } catch {
    return {};
  }
}

function answer(url, init) {
  const {pathname} = new URL(url);
  const body = readBody(init);
  if (pathname.endsWith('/oauth/userinfo')) return json(SAMPLE_USER);
  if (pathname.endsWith('/authz/check')) {
    return json({allowed: SAMPLE_GRANTS.permissions.includes(body.permission), permission: body.permission});
  }
  if (pathname.endsWith('/zanzibar/check')) {
    return json({...body, allowed: SAMPLE_GRANTS.relations.includes(body.relation)});
  }
  if (pathname.endsWith('/abac/check')) {
    return json({allowed: SAMPLE_GRANTS.abacActions.includes(body.action), decision: 'sample'});
  }
  if (pathname.endsWith('/oauth/revoke')) return json({});
  // The email-first step: the methods that the sample organization offers.
  // The real server gives this same answer for every address.
  if (pathname.endsWith('/oauth/check-email')) {
    return json({exists: true, magic_link_enabled: true, passkey_enabled: true, password_enabled: true});
  }
  if (pathname.endsWith('/oauth/magic-link')) {
    note('In your app, LumoAuth now sends the sign-in link by email. The preview sends nothing.');
    return json({status: 'sent'});
  }
  note('In your app, this step sends a request to your LumoAuth organization. The preview has none.');
  return json({error: 'preview', error_description: 'This preview has no LumoAuth organization behind it.'}, 400);
}

function install() {
  if (typeof window === 'undefined' || window.__lumoPreviewInstalled) return;
  window.__lumoPreviewInstalled = true;

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url ?? '';
    if (!url.startsWith(PREVIEW_ORIGIN)) return realFetch(input, init);
    return Promise.resolve(answer(url, init));
  };

  // Navigation API: cancel the redirect to the hosted pages. Browsers without
  // it get the click guard in PreviewAuth below.
  if (window.navigation?.addEventListener) {
    window.navigation.addEventListener('navigate', (event) => {
      if (!event.destination?.url?.startsWith(PREVIEW_ORIGIN)) return;
      if (event.cancelable) event.preventDefault();
      const path = new URL(event.destination.url).pathname;
      note(
        path.includes('/logout') || path.includes('/signed-out')
          ? 'In your app, this ends the session and returns to your sign-out page.'
          : path.includes('/account')
            ? 'In your app, this opens the hosted account pages.'
            : 'In your app, this opens the hosted sign-in page of your organization.',
      );
    });
  }
}

// The provider binds fetch when it is constructed, so the wrapper must be in
// place before the first render of any preview.
install();

function tokenStore(signedIn) {
  let tokens = signedIn
    ? {accessToken: 'preview-access-token', refreshToken: null, idToken: null, expiresAt: Date.now() + 3600_000}
    : {accessToken: null, refreshToken: null, idToken: null, expiresAt: null};
  return {
    name: 'preview',
    get: () => tokens,
    set: (next) => {
      tokens = next;
    },
    clear: () => {
      tokens = {accessToken: null, refreshToken: null, idToken: null, expiresAt: null};
    },
  };
}

/** Elements that leave the page in an app. Only used without the Navigation API. */
const LEAVING = '.la-social-btn, .la-dropdown-item, .la-profile-signout-btn';

export default function PreviewAuth({signedIn = false, authStrategy = 'pkce', children}) {
  const storage = useMemo(() => tokenStore(signedIn), [signedIn]);
  const ref = React.useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const hasNavigationApi = Boolean(window.navigation?.addEventListener);
    const guard = (event) => {
      const origin = event.target instanceof Element ? event.target : null;
      if (!origin) return;
      // A link of a card ("Sign up", "Sign in") points at a page of the
      // reader's own app. On this site that page does not exist.
      const link = origin.closest('a[href]');
      if (link && !link.getAttribute('href').startsWith('#')) {
        event.preventDefault();
        note('In your app, this link goes to a page of your own, for example your sign-up page.');
        return;
      }
      // The error card of <AuthCallback> goes to the home page of the app.
      if (origin.closest('.la-alert-error ~ .la-btn-primary')) {
        event.preventDefault();
        event.stopPropagation();
        note('In your app, this button goes to your home page.');
        return;
      }
      if (hasNavigationApi) return;
      const leaving = origin.closest(LEAVING);
      const pkceSubmit = authStrategy === 'pkce' && origin.closest('.la-card .la-btn-primary');
      if (!leaving && !pkceSubmit) return;
      event.preventDefault();
      event.stopPropagation();
      note('In your app, this step leaves the page for the hosted LumoAuth pages.');
    };
    el.addEventListener('click', guard, true);
    return () => el.removeEventListener('click', guard, true);
  }, [authStrategy]);

  return (
    <div ref={ref} className="cat-preview__auth">
      <LumoAuthProvider
        domain={PREVIEW_ORIGIN}
        orgId={PREVIEW_ORG}
        clientId="preview-client"
        authStrategy={authStrategy}
        redirectUri={`${PREVIEW_ORIGIN}/callback`}
        afterSignInUrl={`${PREVIEW_ORIGIN}/signed-in`}
        afterSignUpUrl={`${PREVIEW_ORIGIN}/signed-in`}
        afterSignOutUrl={`${PREVIEW_ORIGIN}/signed-out`}
        storage={storage}
        crossTab={false}>
        {children}
      </LumoAuthProvider>
    </div>
  );
}
