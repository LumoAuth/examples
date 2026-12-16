import { Link } from "react-router";
import { sessionContext } from "~/session.server";
import type { Route } from "./+types/home";

// Only these fields reach the browser, never the tokens.
export function loader({ context }: Route.LoaderArgs) {
  return { user: context.get(sessionContext).current?.user ?? null };
}

export default function Home({ loaderData: { user } }: Route.ComponentProps) {
  if (!user) {
    return (
      <main>
        <h1>You are signed out</h1>
        <p>
          <a href="/auth/login">Sign in</a>
        </p>
      </main>
    );
  }
  return (
    <main>
      <h1>Hi {user.email ?? user.id}</h1>
      <p>
        <Link to="/profile">Profile</Link> &middot; <Link to="/editor">Editor</Link>
      </p>
      <form method="post" action="/auth/logout">
        <button>Sign out</button>
      </form>
    </main>
  );
}
