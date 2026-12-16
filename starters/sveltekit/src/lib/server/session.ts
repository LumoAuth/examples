import { createHash } from 'node:crypto';
import { LumoAuthApiError } from '@lumoauth/backend';
import type { TokenResponse } from '@lumoauth/backend';
import type { Cookies } from '@sveltejs/kit';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { ORIGIN, SESSION_SECRET } from '$app/env/private';
import { auth, clientSecret } from './lumoauth.ts';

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
const key = createHash('sha256').update(SESSION_SECRET).digest();

// ── Encrypted cookies ───────────────────────────────────────────────
// The browser holds the cookies and cannot read them. The audience names the
// cookie, so the value of one cookie is not accepted as another.

async function writeCookie(cookies: Cookies, name: string, value: object, maxAge: number) {
	const sealed = await new EncryptJWT({ value })
		.setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
		.setAudience(name)
		.setExpirationTime(Math.floor(Date.now() / 1000) + maxAge)
		.encrypt(key);
	// A browser drops a cookie above 4096 bytes without a message.
	if (name.length + sealed.length > 4000) {
		throw new Error(`The ${name} cookie is too large. Remove claims from the tokens, or keep sessions in a store.`);
	}
	cookies.set(name, sealed, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: ORIGIN.startsWith('https:'),
		maxAge
	});
}

async function readCookie<T>(cookies: Cookies, name: string): Promise<T | null> {
	const sealed = cookies.get(name);
	if (!sealed) return null;
	try {
		return (await jwtDecrypt<{ value: T }>(sealed, key, { audience: name })).payload.value;
	} catch {
		return null; // Expired, changed, or written with another SESSION_SECRET.
	}
}

// ── Sign-in in progress ─────────────────────────────────────────────

export const saveSignIn = (cookies: Cookies, signIn: SignIn) =>
	writeCookie(cookies, 'signin', signIn, 600);

/** Returns the sign-in in progress and ends it, so a callback works once. */
export async function takeSignIn(cookies: Cookies) {
	const signIn = await readCookie<SignIn>(cookies, 'signin');
	cookies.delete('signin', { path: '/' });
	return signIn;
}

// ── Session ─────────────────────────────────────────────────────────

export const saveSession = (cookies: Cookies, session: Session) =>
	writeCookie(cookies, 'session', session, SESSION_DAYS * 24 * 60 * 60);

export const clearSession = (cookies: Cookies) => cookies.delete('session', { path: '/' });

export const tokensOf = (tokens: TokenResponse) => ({
	accessToken: tokens.access_token,
	expiresAt: Date.now() + tokens.expires_in * 1000,
	...(tokens.refresh_token && { refreshToken: tokens.refresh_token }),
	...(tokens.id_token && { idToken: tokens.id_token })
});

/** The session of this request, with an access token that is still valid. */
export async function readSession(cookies: Cookies): Promise<Session | null> {
	const session = await readCookie<Session>(cookies, 'session');
	if (!session || session.expiresAt - Date.now() > REFRESH_BEFORE) return session;

	const tokens = session.refreshToken ? await refresh(session.refreshToken) : null;
	if (!tokens) {
		clearSession(cookies);
		return null;
	}
	const renewed = { ...session, ...tokensOf(tokens) };
	await saveSession(cookies, renewed);
	return renewed;
}

// A refresh token works once: LumoAuth ends the session when it sees one again.
// Requests that the browser sends at the same time carry the same cookie, so
// they share one refresh. With several servers, share this through a store.
const refreshes = new Map<string, Promise<TokenResponse | null>>();

function refresh(refreshToken: string) {
	let pending = refreshes.get(refreshToken);
	if (!pending) {
		pending = auth.refreshToken(refreshToken, { clientSecret }).catch((error) => {
			// Expired or revoked: the person signs in again.
			if (error instanceof LumoAuthApiError && error.code === 'invalid_grant') return null;
			refreshes.delete(refreshToken); // For example a network error: the next request tries again.
			throw error;
		});
		refreshes.set(refreshToken, pending);
		setTimeout(() => refreshes.delete(refreshToken), 60_000).unref();
	}
	return pending;
}
