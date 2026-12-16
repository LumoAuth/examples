import { Link } from "react-router";
import { requirePermission } from "~/lumoauth.server";
import { sessionContext } from "~/session.server";
import type { Route } from "./+types/editor";

// LumoAuth answers for each request, so a change of roles applies at once.
export async function loader({ context }: Route.LoaderArgs) {
  await requirePermission(context.get(sessionContext).current, "documents.edit");
  return null;
}

export default function Editor() {
  return (
    <main>
      <h1>Editor</h1>
      <p>
        You hold the permission <code>documents.edit</code>.
      </p>
      <p>
        <Link to="/">Home</Link>
      </p>
    </main>
  );
}
