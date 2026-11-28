// A document page that shows each control only to a person who may use it.
// Each check asks LumoAuth with the access token of the signed-in person.
import { Protect, SignedIn, SignedOut, SignInButton, usePermission, useUser } from '@lumoauth/react';

const permission = import.meta.env.PERMISSION;

// A hook decides one control. The button stays, but it is disabled.
function SaveButton() {
  const { allowed, isLoading } = usePermission(permission);
  return (
    <button disabled={isLoading || !allowed} onClick={() => alert('Your API checks the permission again.')}>
      Save
    </button>
  );
}

function Document() {
  const user = useUser();
  return (
    <>
      <p>Signed in as {user?.name ?? user?.email}</p>
      <h1>Q4 report</h1>

      {/* Protect wraps a block. Without the permission, the fallback shows. */}
      <Protect permission={permission} fallback={<p>Read only: you may not edit documents.</p>}>
        <p>Editor toolbar: bold, italic, insert table</p>
      </Protect>
      <SaveButton />

      {/* A relationship: is this person a viewer of this one document? */}
      <Protect zanzibar={{ object: 'document:q4-report', relation: 'viewer' }} fallback={<p>Not shared with you.</p>}>
        <p>Shared with you: comments of the finance team</p>
      </Protect>

      {/* An attribute policy: may this person read documents? */}
      <Protect abac={{ resourceType: 'document', action: 'read' }} fallback={<p>The policy hides the history.</p>}>
        <p>Version history: 12 versions</p>
      </Protect>
    </>
  );
}

export default function App() {
  return (
    <main>
      <SignedOut>
        <p>Nobody is signed in.</p>
        <SignInButton />
      </SignedOut>
      <SignedIn>
        <Document />
      </SignedIn>
    </main>
  );
}
