import type { PageServerLoad } from './$types';

// Only these fields reach the browser, never the tokens.
export const load: PageServerLoad = ({ locals }) => ({ user: locals.session?.user ?? null });
