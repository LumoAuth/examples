import { error, redirect } from '@sveltejs/kit';
import { signOutDecision } from '@lumoauth/backend';
import { LUMOAUTH_URL, ORIGIN } from '$app/env/private';
import { auth, clientSecret } from '#lib/server/lumoauth.ts';
import { clearSession } from '#lib/server/session.ts';
import type { RequestHandler } from './$types';

// POST only, and only from a page of this app: another site cannot sign the person out.
export const POST: RequestHandler = async ({ cookies, locals, request }) => {
	const decision = signOutDecision({
		method: request.method,
		origin: request.headers.get('origin'),
		fetchSite: request.headers.get('sec-fetch-site'),
		appOrigin: ORIGIN
	});
	if (decision !== 'sign-out') error(403, 'Sign-out refused: the request did not come from this app.');

	const session = locals.session;
	clearSession(cookies);
	if (!session) redirect(303, '/');

	if (session.refreshToken) {
		await auth.revokeToken(session.refreshToken, undefined, {
			clientSecret,
			tokenTypeHint: 'refresh_token'
		});
	}
	// Ends the LumoAuth session too, and then returns to the start page.
	const url = auth.buildEndSessionUrl({
		idTokenHint: session.idToken,
		postLogoutRedirectUri: `${ORIGIN}/`
	});
	redirect(303, url, { external: [LUMOAUTH_URL] });
};
