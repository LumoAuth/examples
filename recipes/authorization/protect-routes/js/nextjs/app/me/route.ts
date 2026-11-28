// GET /me, for a valid access token.
import { withToken } from '../../lib/protect';

export const GET = withToken(async (request, { sub }) => Response.json({ sub }));
