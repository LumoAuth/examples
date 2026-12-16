import { auth } from '@lumoauth/nextjs/server';
import { getPublicConfigStatus, getServerConfig, nextAuthOverrides } from '@/lib/config';
import { decodeJwt, type DecodedJwt } from '@/lib/jwt';
import { readServerSession } from '@/lib/session';

export interface FlowStep {
  id: string;
  title: string;
  state: 'pending' | 'active' | 'done' | 'failed';
  request?: { method: string; url: string };
  status?: number;
  note?: string;
  error?: string;
  decodedToken?: DecodedJwt | null;
  tokenTitle?: string;
  /** Who checked the signature of this token. Empty while nobody has. */
  tokenVerifiedBy?: string;
  docsHref?: string;
}

export interface WikiArticle {
  slug: string;
  title: string;
  category: string;
  owner: string;
  updated_at: string;
  summary: string;
  highlights: string[];
  body: string;
}

export interface WikiCaller {
  sub: string;
  iss: string;
  aud: string[];
  client_id: string | null;
  scopes: string[];
  is_delegated: boolean;
  actor: string | null;
  act: Record<string, unknown> | null;
}

function basicAuthHeader(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

function hintForIdpError(errorCode: string, orgAUrl: string): string {
  switch (errorCode) {
    case 'invalid_target':
      return `Organization A refused the target wiki audience. Check that an active Cross App Access policy exists for "Deskmate Assistant" at ${orgAUrl}.`;
    case 'unauthorized_client':
      return `Turn on "Can obtain assertions" for "Deskmate Assistant" in Step 3 at ${orgAUrl}.`;
    case 'invalid_request':
      return `Turn on the IdP role ("Issue identity assertions") in Step 1 at ${orgAUrl}.`;
    case 'invalid_scope':
      return `Add "wiki:read" to Allowed scopes on the grant policy at ${orgAUrl}.`;
    default:
      return `Review the Organization A Cross-app access page at ${orgAUrl}.`;
  }
}

function hintForWikiError(errorCode: string, orgBUrl: string): string {
  switch (errorCode) {
    case 'unsupported_grant_type':
      return `Turn on the Resource role ("Accept identity assertions") in Step 1 at ${orgBUrl}.`;
    case 'unauthorized_client':
      return `Turn on "Can redeem assertions" for "Northwind Wiki" in Step 3 at ${orgBUrl}.`;
    case 'invalid_grant':
      return `Check that Organization A is registered as a trusted provider in Step 2 at ${orgBUrl}, and that the employee exists in Organization B with a verified email address.`;
    default:
      return `Review the Organization B Cross-app access page at ${orgBUrl}.`;
  }
}

function synthesizeAnswer(question: string, articles: WikiArticle[]): string {
  if (articles.length === 0) {
    return `I searched the Northwind Labs Wiki for "${question}", but no internal policy article matched those keywords. Try asking about travel, security, expenses, remote work, or incident response.`;
  }
  const top = articles[0];
  const bullets = top.highlights.map((item) => `• ${item}`).join('\n');
  const others =
    articles.length > 1
      ? `\n\nAlso relevant: ${articles
          .slice(1)
          .map((a) => a.title)
          .join(', ')}.`
      : '';
  return `According to the Northwind Labs ${top.title} (updated ${top.updated_at}, owner: ${top.owner}):\n\n${top.summary}\n\n${bullets}${others}`;
}

export async function POST(request: Request) {
  const cfg = getServerConfig();
  const publicCfg = getPublicConfigStatus();
  if (!cfg) {
    return Response.json(
      { ok: false, error: 'Deskmate is not configured yet. Complete the settings in .env first.' },
      { status: 503 },
    );
  }

  let question = '';
  try {
    const body = (await request.json()) as { question?: unknown };
    question = typeof body?.question === 'string' ? body.question.trim() : '';
  } catch {
    return Response.json({ ok: false, error: 'Send a JSON body with a "question" string.' }, { status: 400 });
  }

  if (!question) {
    return Response.json({ ok: false, error: 'Enter a question for Deskmate.' }, { status: 400 });
  }

  const idpTokenEndpoint = `${cfg.idpIssuer}/oauth/token`;
  const wikiTokenEndpoint = `${cfg.wikiIssuer}/oauth/token`;
  const wikiArticlesUrl = `${cfg.wikiApiUrl}/articles?q=${encodeURIComponent(question)}`;

  const steps: FlowStep[] = [
    {
      id: 'sign-in',
      title: 'Employee signed in at Organization A (IdP)',
      state: 'pending',
      request: { method: 'GET', url: '/api/auth/callback' },
      docsHref: 'https://docs.lumoauth.dev/quickstarts/nextjs',
    },
    {
      id: 'id-jag-exchange',
      title: 'Deskmate asks Organization A for an identity assertion (ID-JAG)',
      state: 'pending',
      request: { method: 'POST', url: idpTokenEndpoint },
      docsHref: 'https://docs.lumoauth.dev/agents/cross-app-access#idp-role--issuing-id-jags',
    },
    {
      id: 'jwt-bearer-redeem',
      title: 'Deskmate redeems the ID-JAG at Organization B (no consent screen)',
      state: 'pending',
      request: { method: 'POST', url: wikiTokenEndpoint },
      docsHref: 'https://docs.lumoauth.dev/agents/cross-app-access#resource-as-role--accepting-id-jags',
    },
    {
      id: 'wiki-api-call',
      title: 'Deskmate reads matching articles from the Wiki API',
      state: 'pending',
      request: { method: 'GET', url: wikiArticlesUrl },
      docsHref: 'https://docs.lumoauth.dev/quickstarts/python',
    },
  ];

  // Step 1: confirm the Organization A session and load the ID token from the httpOnly cookie.
  const sessionInfo = await auth(nextAuthOverrides(cfg));
  const serverSession = await readServerSession(cfg.sessionSecret);
  const idToken = serverSession?.idToken ?? null;

  if (!sessionInfo.isSignedIn || !idToken) {
    steps[0] = {
      ...steps[0],
      state: 'failed',
      status: 401,
      error: 'No Organization A ID token is present in the session. Sign in again with the openid scope.',
    };
    return Response.json({ ok: false, error: steps[0].error, steps }, { status: 401 });
  }

  steps[0] = {
    ...steps[0],
    state: 'done',
    status: 200,
    note: 'Organization A issued an OIDC ID token during sign-in. Deskmate keeps it inside the encrypted server session cookie.',
    decodedToken: decodeJwt(idToken),
    tokenTitle: 'Organization A ID token',
  };

  // Step 2: RFC 8693 token exchange at Organization A -> Identity Assertion Authorization Grant (ID-JAG).
  let idJag = '';
  try {
    const idJagBody = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requested_token_type: 'urn:ietf:params:oauth:token-type:id-jag',
      subject_token: idToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      audience: cfg.wikiIssuer,
      resource: cfg.wikiResourceUri,
      scope: 'wiki:read',
    });

    const idJagRes = await fetch(idpTokenEndpoint, {
      method: 'POST',
      headers: {
        Authorization: basicAuthHeader(cfg.idpClientId, cfg.idpClientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: idJagBody.toString(),
      cache: 'no-store',
    });

    const idJagJson = (await idJagRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!idJagRes.ok || typeof idJagJson.access_token !== 'string') {
      const oauthError = String(idJagJson.error || 'token_exchange_failed');
      const oauthDesc = String(idJagJson.error_description || `Organization A answered ${idJagRes.status}.`);
      const hint = hintForIdpError(oauthError, publicCfg.idpDelegationUrl);
      steps[1] = {
        ...steps[1],
        state: 'failed',
        status: idJagRes.status,
        error: `${oauthError}: ${oauthDesc}`,
        note: hint,
      };
      return Response.json(
        {
          ok: false,
          error: `Organization A refused the grant (${oauthError}): ${oauthDesc}`,
          hint,
          steps,
        },
        { status: 403 },
      );
    }

    idJag = idJagJson.access_token;
    steps[0] = { ...steps[0], tokenVerifiedBy: 'Organization A' };
    steps[1] = {
      ...steps[1],
      state: 'done',
      status: idJagRes.status,
      note:
        'Organization A checked its Cross App Access policy and signed a single-use, 5-minute ID-JAG naming Organization B as audience and the Wiki client ID at the target.',
      decodedToken: decodeJwt(idJag),
      tokenTitle: 'Identity Assertion Grant (ID-JAG)',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error calling Organization A.';
    steps[1] = { ...steps[1], state: 'failed', error: message };
    return Response.json({ ok: false, error: message, steps }, { status: 502 });
  }

  // Step 3: RFC 7523 jwt-bearer redemption at Organization B -> Wiki access token (no consent screen).
  let wikiAccessToken = '';
  try {
    const redeemBody = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: idJag,
    });

    const redeemRes = await fetch(wikiTokenEndpoint, {
      method: 'POST',
      headers: {
        Authorization: basicAuthHeader(cfg.wikiClientId, cfg.wikiClientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: redeemBody.toString(),
      cache: 'no-store',
    });

    const redeemJson = (await redeemRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!redeemRes.ok || typeof redeemJson.access_token !== 'string') {
      const oauthError = String(redeemJson.error || 'jwt_bearer_failed');
      const oauthDesc = String(redeemJson.error_description || `Organization B answered ${redeemRes.status}.`);
      const hint = hintForWikiError(oauthError, publicCfg.wikiDelegationUrl);
      steps[2] = {
        ...steps[2],
        state: 'failed',
        status: redeemRes.status,
        error: `${oauthError}: ${oauthDesc}`,
        note: hint,
      };
      return Response.json(
        {
          ok: false,
          error: `Organization B refused the assertion (${oauthError}): ${oauthDesc}`,
          hint,
          steps,
        },
        { status: 403 },
      );
    }

    wikiAccessToken = redeemJson.access_token;
    steps[1] = { ...steps[1], tokenVerifiedBy: 'Organization B' };
    steps[2] = {
      ...steps[2],
      state: 'done',
      status: redeemRes.status,
      note:
        'Organization B verified the ID-JAG against Organization A keys, matched the employee by verified email, and minted a wiki:read access token with an act claim and no refresh token.',
      decodedToken: decodeJwt(wikiAccessToken),
      tokenTitle: 'Organization B Wiki access token',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error calling Organization B.';
    steps[2] = { ...steps[2], state: 'failed', error: message };
    return Response.json({ ok: false, error: message, steps }, { status: 502 });
  }

  // Step 4: Call the FastAPI Wiki API with the Organization B access token.
  try {
    const wikiRes = await fetch(wikiArticlesUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${wikiAccessToken}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    const wikiJson = (await wikiRes.json().catch(() => ({}))) as {
      articles?: WikiArticle[];
      caller?: WikiCaller;
      detail?: { error?: string; error_description?: string } | string;
    };

    if (!wikiRes.ok) {
      const detail =
        typeof wikiJson.detail === 'string'
          ? wikiJson.detail
          : wikiJson.detail?.error_description || wikiJson.detail?.error || `Wiki API answered ${wikiRes.status}.`;
      steps[3] = {
        ...steps[3],
        state: 'failed',
        status: wikiRes.status,
        error: detail,
        note: 'The Wiki API verifies signature, issuer (Organization B), audience (WIKI_RESOURCE_URI), expiry, and scope wiki:read.',
      };
      return Response.json({ ok: false, error: detail, steps }, { status: wikiRes.status });
    }

    const articles = Array.isArray(wikiJson.articles) ? wikiJson.articles : [];
    const caller = wikiJson.caller ?? null;
    steps[2] = { ...steps[2], tokenVerifiedBy: 'the Wiki API' };
    steps[3] = {
      ...steps[3],
      state: 'done',
      status: wikiRes.status,
      note: `FastAPI verified the Organization B token locally via lumoauth.fastapi.require_access_token and returned ${articles.length} matching article(s).`,
    };

    return Response.json({
      ok: true,
      answer: synthesizeAnswer(question, articles),
      articles,
      caller,
      steps,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? `Could not reach the Wiki API at ${cfg.wikiApiUrl}: ${err.message}`
        : `Could not reach the Wiki API at ${cfg.wikiApiUrl}.`;
    steps[3] = {
      ...steps[3],
      state: 'failed',
      error: message,
      note: 'Start the FastAPI service with `npm run dev` or `uvicorn main:app --port 8001` inside wiki-api/.',
    };
    return Response.json({ ok: false, error: message, steps }, { status: 502 });
  }
}
