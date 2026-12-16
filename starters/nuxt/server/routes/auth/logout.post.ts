import { signOutDecision } from '@lumoauth/backend'

// POST only, and only from a page of this app: another site cannot sign the person out.
export default defineEventHandler(async (event) => {
  const decision = signOutDecision({
    method: event.method,
    origin: getHeader(event, 'origin'),
    fetchSite: getHeader(event, 'sec-fetch-site'),
    appOrigin,
  })
  if (decision !== 'sign-out') {
    throw createError({ statusCode: 403, message: 'Sign-out refused: the request did not come from this app.' })
  }

  const { session } = event.context
  await endSession(event)
  if (!session) return sendRedirect(event, '/', 303)

  if (session.refreshToken) {
    await auth.revokeToken(session.refreshToken, undefined, { clientSecret, tokenTypeHint: 'refresh_token' })
  }
  // Ends the LumoAuth session too, and then returns to the start page.
  const url = auth.buildEndSessionUrl({ idTokenHint: session.idToken, postLogoutRedirectUri: `${appOrigin}/` })
  return sendRedirect(event, url, 303)
})
