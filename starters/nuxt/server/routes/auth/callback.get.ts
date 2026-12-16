export default defineEventHandler(async (event) => {
  const signIn = await useSignIn(event)
  const { state, nonce, codeVerifier } = signIn.data
  await signIn.clear() // A callback works once.
  const query = getQuery(event)
  // No code: the person cancelled. Another state: the answer is not for this browser.
  if (!state || !nonce || !codeVerifier || typeof query.code !== 'string' || query.state !== state) {
    throw createError({
      statusCode: 400,
      message: 'The sign-in was not completed. Go to the start page and sign in again.',
    })
  }

  const tokens = await auth.exchangeCodeForTokens({ code: query.code, redirectUri, codeVerifier, clientSecret })
  const claims = await verifyIdToken(tokens.id_token ?? '', nonce)
  await saveSession(event, { user: { id: claims.sub, email: claims.email }, ...tokensOf(tokens) })
  return sendRedirect(event, '/')
})
