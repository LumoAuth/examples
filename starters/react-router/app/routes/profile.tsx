import { Link } from "react-router";
import { requireSession } from "~/lumoauth.server";
import { sessionContext } from "~/session.server";
import type { Route } from "./+types/profile";

// Signed-out visitors go to the sign-in.
export function loader({ context }: Route.LoaderArgs) {
  return { user: requireSession(context.get(sessionContext).current).user };
}

export default function Profile({ loaderData: { user } }: Route.ComponentProps) {
  return (
    <main>
      <h1>Profile</h1>
      <dl>
        <dt>User ID</dt>
        <dd>{user.id}</dd>
        <dt>Email</dt>
        <dd>{user.email}</dd>
      </dl>
      <p>
        <Link to="/">Home</Link>
      </p>
    </main>
  );
}
