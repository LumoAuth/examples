// The protected route: 401 without a session.
export default defineEventHandler(event => requireSession(event).user)
