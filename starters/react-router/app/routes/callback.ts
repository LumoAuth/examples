import { redirect } from "react-router";
import { env } from "~/env.server";
import { auth, redirectUri, verifyIdToken } from "~/lumoauth.server";
import { readSignIn, sessionContext, signInCookie, tokensOf } from "~/session.server";
import type { Route } from "./+types/callback";

export async function loader({ request, context }: Route.LoaderArgs) {
  const params = new URL(request.url).searchParams;
  const signIn = await readSignIn(request);
  const headers = { "Set-Cookie": await signInCookie(null) }; // A callback works once.
  const code = params.get("code");
  // No code: the person cancelled. Another state: the answer is not for this browser.
  if (!signIn || !code || params.get("state") !== signIn.state) {
    return new Response("The sign-in was not completed. Go to the start page and sign in again.", { status: 400, headers });
  }

  const tokens = await auth.exchangeCodeForTokens({
    code,
    redirectUri,
    codeVerifier: signIn.codeVerifier,
    clientSecret: env.clientSecret,
  });
  const claims = await verifyIdToken(tokens.id_token ?? "", signIn.nonce);
  context.get(sessionContext).current = { user: { id: claims.sub, email: claims.email }, ...tokensOf(tokens) };
  return redirect("/", { headers });
}
