// LumoAuth answers for each request, so a change of roles applies at once.
export default defineEventHandler(async (event) => {
  await requirePermission(event, 'documents.edit')
  return { permission: 'documents.edit' }
})
