import { requirePermission } from '#lib/server/lumoauth.ts';
import type { PageServerLoad } from './$types';

// LumoAuth answers for each request, so a change of roles applies at once.
export const load: PageServerLoad = async ({ locals }) => {
	await requirePermission(locals.session, 'documents.edit');
};
