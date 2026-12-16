import { createHash } from "node:crypto";
import { LumoAuthApiError } from "@lumoauth/backend";
import type { TokenResponse } from "@lumoauth/backend";
import { EncryptJWT, jwtDecrypt } from "jose";
import { createContext, type MiddlewareFunction } from "react-router";
import { env } from "./env.server";
import { auth } from "./lumoauth.server";

export interface Session {
  user: { id: string; email?: string };
  accessToken: string;
  /** When the access token expires, in milliseconds. */
  expiresAt: number;
  refreshToken?: string;
  idToken?: string;
}

/** What the callback needs from the request that started the sign-in. */
export interface SignIn {
  state: string;
  nonce: string;
  codeVerifier: string;
}

const SESSION_DAYS = 7;
const REFRESH_BEFORE = 60_000;
const key = createHash("sha256").update(env.sessionSecret).digest();

// ── Encrypted cookies ───────────────────────────────────────────────
// The browser holds the cookies and cannot read them. The audience names the
// cookie, so the value of one cookie is not accepted as another.
// createCookieSessionStorage() of React Router signs a cookie but does not
// encrypt it, and the session holds tokens.

async function writeCookie(name: string, value: object | null, maxAge: number) {
  const sealed = value
    ? await new EncryptJWT({ value })
        .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
        .setAudience(name)
        .setExpirationTime(Math.floor(Date.now() / 1000) + maxAge)
        .encrypt(key)
    : "";
  // A browser drops a cookie above 4096 bytes without a message.
  if (name.length + sealed.length > 4000) {
    throw new Error(`The ${name} cookie is too large. Remove claims from the tokens, or keep sessions in a store.`);
  }
  const secure = env.appUrl.startsWith("https:") ? "; Secure" : "";
  return `${name}=${sealed}; Path=/; Max-Age=${value ? maxAge : 0}; HttpOnly; SameSite=Lax${secure}`;
}

async function readCookie<T>(request: Request, name: string): Promise<T | null> {
  const sealed = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1];
  if (!sealed) return null;
  try {
    return (await jwtDecrypt<{ value: T }>(sealed, key, { audience: name })).payload.value;
  } catch {
    return null; // Expired, changed, or written with another SESSION_SECRET.
  }
}

// ── Sign-in in progress ─────────────────────────────────────────────

export const readSignIn = (request: Request) => readCookie<SignIn>(request, "signin");

/** The Set-Cookie value that keeps a sign-in for ten minutes, or removes it with null. */
export const signInCookie = (signIn: SignIn | null) => writeCookie("signin", signIn, 600);

// ── Session ─────────────────────────────────────────────────────────

/** The session of the request. Assign `current` to change it: null signs out. */
export const sessionContext = createContext<{ current: Session | null }>();

/** Reads the session before the route runs, and writes the cookie after it if the session changed. */
export const sessionMiddleware: MiddlewareFunction<Response> = async ({ request, context }, next) => {
  const stored = await readCookie<Session>(request, "session");
  const session = { current: stored && (await withFreshToken(stored)) };
  context.set(sessionContext, session);

  const response = await next();
  if (session.current !== stored) {
    response.headers.append("Set-Cookie", await writeCookie("session", session.current, SESSION_DAYS * 24 * 60 * 60));
  }
  return response;
};

export const tokensOf = (tokens: TokenResponse) => ({
  accessToken: tokens.access_token,
  expiresAt: Date.now() + tokens.expires_in * 1000,
  ...(tokens.refresh_token && { refreshToken: tokens.refresh_token }),
  ...(tokens.id_token && { idToken: tokens.id_token }),
});

async function withFreshToken(session: Session): Promise<Session | null> {
  if (session.expiresAt - Date.now() > REFRESH_BEFORE) return session;
  const tokens = session.refreshToken ? await refresh(session.refreshToken) : null;
  return tokens && { ...session, ...tokensOf(tokens) };
}

// A refresh token works once: LumoAuth ends the session when it sees one again.
// Requests that the browser sends at the same time carry the same cookie, so
// they share one refresh. With several servers, share this through a store.
const refreshes = new Map<string, Promise<TokenResponse | null>>();

function refresh(refreshToken: string) {
  let pending = refreshes.get(refreshToken);
  if (!pending) {
    pending = auth.refreshToken(refreshToken, { clientSecret: env.clientSecret }).catch((error) => {
      // Expired or revoked: the person signs in again.
      if (error instanceof LumoAuthApiError && error.code === "invalid_grant") return null;
      refreshes.delete(refreshToken); // For example a network error: the next request tries again.
      throw error;
    });
    refreshes.set(refreshToken, pending);
    setTimeout(() => refreshes.delete(refreshToken), 60_000).unref();
  }
  return pending;
}
