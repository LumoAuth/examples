import { redirect } from '@sveltejs/kit';
import { generateState } from '@lumoauth/backend';
import { LUMOAUTH_URL } from '$app/env/private';
import { auth, redirectUri } from '#lib/server/lumoauth.ts';
import { saveSignIn } from '#lib/server/session.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies }) => {
	const nonce = generateState();
	// Creates the PKCE verifier and the state.
	const { url, state, codeVerifier } = await auth.buildAuthorizationUrl({
		redirectUri,
		extraParams: { nonce }
	});
	await saveSignIn(cookies, { state, nonce, codeVerifier });
	redirect(303, url, { external: [LUMOAUTH_URL] });
};
