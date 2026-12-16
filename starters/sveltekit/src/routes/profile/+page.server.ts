import { requireSession } from '#lib/server/lumoauth.ts';
import type { PageServerLoad } from './$types';

// Signed-out visitors go to the sign-in.
export const load: PageServerLoad = ({ locals }) => ({ user: requireSession(locals.session).user });
