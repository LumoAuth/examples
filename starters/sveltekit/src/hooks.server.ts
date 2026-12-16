import type { Handle } from '@sveltejs/kit/hooks';
import { readSession } from '#lib/server/session.ts';

// Runs for every request. Pages and endpoints read `locals.session`.
export const handle: Handle = async ({ event, resolve }) => {
	event.locals.session = await readSession(event.cookies);
	return resolve(event);
};
