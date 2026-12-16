import { error, redirect } from '@sveltejs/kit';
import { auth, clientSecret, redirectUri, verifyIdToken } from '#lib/server/lumoauth.ts';
import { saveSession, takeSignIn, tokensOf } from '#lib/server/session.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const signIn = await takeSignIn(cookies);
	const code = url.searchParams.get('code');
	// No code: the person cancelled. Another state: the answer is not for this browser.
	if (!signIn || !code || url.searchParams.get('state') !== signIn.state) {
		error(400, 'The sign-in was not completed. Go to the start page and sign in again.');
	}

	const tokens = await auth.exchangeCodeForTokens({
		code,
		redirectUri,
		codeVerifier: signIn.codeVerifier,
		clientSecret
	});
	const claims = await verifyIdToken(tokens.id_token ?? '', signIn.nonce);
	await saveSession(cookies, {
		user: { id: claims.sub, email: claims.email },
		...tokensOf(tokens)
	});
	redirect(303, '/');
};
