import { error, redirect } from '@sveltejs/kit';
import { BackendAuthModule, LumoAuthAuthenticationError, LumoAuthBackend } from '@lumoauth/backend';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
	LUMOAUTH_CLIENT_ID,
	LUMOAUTH_CLIENT_SECRET,
	LUMOAUTH_ORG_ID,
	LUMOAUTH_URL,
	ORIGIN
} from '$app/env/private';
import type { Session } from './session.ts';

export const clientSecret = LUMOAUTH_CLIENT_SECRET;
export const redirectUri = `${ORIGIN}/auth/callback`;

/** The OAuth calls: authorization URL, code exchange, refresh, revocation, end of session. */
export const auth = new BackendAuthModule({
	baseUrl: LUMOAUTH_URL,
	orgId: LUMOAUTH_ORG_ID,
	clientId: LUMOAUTH_CLIENT_ID
});

const keys = createRemoteJWKSet(new URL(auth.address.wellKnown('jwks.json')));

/** Checks the ID token of a sign-in: signature, issuer, audience, expiry and nonce. */
export async function verifyIdToken(idToken: string, nonce: string) {
	const { payload } = await jwtVerify(idToken, keys, {
		issuer: auth.address.issuer,
		audience: LUMOAUTH_CLIENT_ID,
		requiredClaims: ['sub', 'exp']
	});
	if (payload.nonce !== nonce) throw new Error('The ID token belongs to another sign-in.');
	return payload as typeof payload & { sub: string; email?: string };
}

/** Sends a signed-out visitor to the sign-in. */
export function requireSession(session: Session | null): Session {
	if (!session) redirect(303, '/auth/login');
	return session;
}

/** Asks LumoAuth whether the signed-in person holds a permission. Answers 403 if not. */
export async function requirePermission(session: Session | null, permission: string) {
	const { accessToken } = requireSession(session);
	const lumo = new LumoAuthBackend({
		baseUrl: LUMOAUTH_URL,
		orgId: LUMOAUTH_ORG_ID,
		secretKey: accessToken,
		cache: false
	});
	const allowed = await lumo.permissions.check(permission).catch((cause) => {
		// The access token was revoked, for example because the LumoAuth session ended.
		if (cause instanceof LumoAuthAuthenticationError) redirect(303, '/auth/login');
		throw cause;
	});
	if (!allowed) error(403, `You need the permission ${permission}.`);
}
