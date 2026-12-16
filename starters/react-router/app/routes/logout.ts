import { signOutDecision } from "@lumoauth/backend";
import { redirect } from "react-router";
import { env } from "~/env.server";
import { auth } from "~/lumoauth.server";
import { sessionContext } from "~/session.server";
import type { Route } from "./+types/logout";

// POST only, and only from a page of this app: another site cannot sign the person out.
export async function action({ request, context }: Route.ActionArgs) {
  const decision = signOutDecision({
    method: request.method,
    origin: request.headers.get("origin"),
    fetchSite: request.headers.get("sec-fetch-site"),
    appOrigin: env.appUrl,
  });
  if (decision !== "sign-out") {
    return new Response("Sign-out refused: the request did not come from this app.", { status: 403 });
  }

  const session = context.get(sessionContext);
  const ended = session.current;
  session.current = null;
  if (!ended) return redirect("/");

  if (ended.refreshToken) {
    await auth.revokeToken(ended.refreshToken, undefined, {
      clientSecret: env.clientSecret,
      tokenTypeHint: "refresh_token",
    });
  }
  // Ends the LumoAuth session too, and then returns to the start page.
  return redirect(
    auth.buildEndSessionUrl({ idTokenHint: ended.idToken, postLogoutRedirectUri: `${env.appUrl}/` }),
  );
}
