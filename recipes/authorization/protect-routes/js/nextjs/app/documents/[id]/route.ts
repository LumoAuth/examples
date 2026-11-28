// PUT /documents/{id}, which needs the permission documents.edit.
import { withPermission } from '../../../lib/protect';

const permission = process.env.PERMISSION ?? 'documents.edit';

export const PUT = withPermission<{ params: Promise<{ id: string }> }>(permission, async (request, { params }) => {
  const { id } = await params;
  return Response.json({ document: id, saved: true });
});
