import { defineEnvVars } from '@sveltejs/kit/env';
import { building } from '$app/env';

// SvelteKit checks these values when the app starts. None of them is public,
// so only server code can import them, from `$app/env/private`.
// `npm run build` loads the app too, and gets a placeholder for a missing value.
const required =
	(minLength = 1) =>
	(value = '') => {
		if (value.length >= minLength) return value;
		if (building) return 'placeholder';
		throw new Error(`Needs at least ${minLength} character(s). Copy .env.example to .env and fill it in.`);
	};
const url = (fallback: string) => (value?: string) => (value || fallback).replace(/\/+$/, '');

export const variables = defineEnvVars({
	LUMOAUTH_URL: { schema: url('https://app.lumoauth.dev') },
	LUMOAUTH_ORG_ID: { schema: required() },
	LUMOAUTH_CLIENT_ID: { schema: required() },
	// Empty for a public (PKCE-only) client such as the Starter App.
	LUMOAUTH_CLIENT_SECRET: { schema: (value) => value || undefined },
	SESSION_SECRET: { schema: required(32) },
	ORIGIN: { schema: url('http://localhost:5173') }
});
