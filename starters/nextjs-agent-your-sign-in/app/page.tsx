import { ExchangeRefused, agentTokenForSignedInUser, type TokenFacts } from '@/lib/acting-for';
import { agent } from '@/lib/lumoauth';
import { chatModel } from '@/lib/model';
import { DEMO_USERS, standIn } from '@/lib/stand-in';
import { currentUser } from '@/lib/user';
import { Chat } from './chat';

// The page depends on the session and on the stored agent, so it is made for each request.
export const dynamic = 'force-dynamic';

function Setup({ command, children }: { command: string; children: string }) {
  return (
    <main>
      <h1>Agent starter for your own sign-in</h1>
      <p className="lead">{children}</p>
      <pre className="command">{command}</pre>
      <p className="hint">Then start the application again.</p>
    </main>
  );
}

/** What the agent's token says, claim by claim. The page never gets the token itself. */
function Token({ facts }: { facts: TokenFacts }) {
  const rows: Array<[string, string, string]> = [
    ['sub', facts.sub, 'The ID of the user in LumoAuth'],
    ['subject_origin.iss', facts.subject_origin.iss, 'Your identity provider'],
    ['subject_origin.sub', facts.subject_origin.sub, 'The ID of the user at your identity provider'],
    ['act.sub', facts.act.sub, `The agent that acts${facts.act.name ? `: ${facts.act.name}` : ''}`],
    ['scope', facts.scope, 'What the agent may do for this user'],
    ['exp', new Date(facts.exp * 1000).toISOString(), 'The end of the token'],
  ];
  return (
    <section className="token" aria-label="The agent's token for this user">
      <h2>The agent&apos;s token for this user</h2>
      <p className="hint">
        The agent sent the user&apos;s token of your identity provider to LumoAuth, and got this token back. It names the user and
        the agent.
      </p>
      <table>
        <tbody>
          {rows.map(([claim, value, meaning]) => (
            <tr key={claim}>
              <th scope="row">
                <code>{claim}</code>
              </th>
              <td>
                <code>{value}</code>
                <span>{meaning}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * A server component: it reads the session on the server, so the browser gets
 * the name of the user and no token.
 */
export default async function Home() {
  const registered = agent.enrollment;
  if (registered === null) {
    return <Setup command="npx lumoauth init --act-for-users">This project has no agent in LumoAuth yet. Run one command in the project folder:</Setup>;
  }
  if (standIn() === null) {
    return <Setup command="npm run setup">The local stand-in for your identity provider has no key yet. Run one command in the project folder:</Setup>;
  }

  const user = await currentUser();
  if (!user) {
    return (
      <main>
        <h1>Agent starter for your own sign-in</h1>
        <p className="lead">
          Your users sign in with the identity provider that you have. The agent acts for the signed-in user, and LumoAuth decides
          about each tool call.
        </p>
        <div className="stand-in">
          <p>
            <strong>Local stand-in for your identity provider.</strong> It signs in a demo user without a password, on this
            computer only.
          </p>
          {DEMO_USERS.map((demo) => (
            <form key={demo.id} method="post" action="/stand-in/sign-in">
              <input type="hidden" name="user" value={demo.id} />
              <button type="submit">Sign in as {demo.name}</button>
            </form>
          ))}
        </div>
      </main>
    );
  }

  let facts: TokenFacts | null = null;
  let refusal: ExchangeRefused | null = null;
  try {
    facts = (await agentTokenForSignedInUser())?.facts ?? null;
  } catch (error) {
    if (!(error instanceof ExchangeRefused)) throw error;
    refusal = error;
  }
  const { scripted } = chatModel();

  return (
    <main>
      <h1>Agent starter for your own sign-in</h1>
      <p className="lead">
        The agent has three tools and acts for the signed-in user. Before a tool runs, LumoAuth Guard asks LumoAuth what this agent
        may do. The page shows the answer for each call.
      </p>

      <div className="bar">
        <span>
          Signed in as <strong>{user.name}</strong> (<code>{user.id}</code>) with the local stand-in
        </span>
        <form method="post" action="/stand-in/sign-out">
          <button type="submit" className="link">
            Sign out
          </button>
        </form>
      </div>

      {refusal && (
        <section className="token" data-refused>
          <h2>LumoAuth refused the token for this user</h2>
          <p className="problem">{refusal.reason}</p>
          <p className="hint">
            Error <code>{refusal.code}</code>. LumoAuth answers in this way while the stand-in is not registered in your
            organization. Run <code>npm run setup</code>, and compare the registration with the values that it prints.{' '}
            {refusal.help && <a href={refusal.help}>Every refusal and its fix</a>}
          </p>
        </section>
      )}

      {facts && (
        <>
          <Token facts={facts} />
          <p className="hint">
            Agent {registered.agent_url ? <a href={registered.agent_url}>{registered.agent_id}</a> : registered.agent_id} holds{' '}
            {registered.capabilities.length > 0 ? registered.capabilities.join(', ') : 'no capability'}.{' '}
            {scripted
              ? 'No model key is set, so a scripted model calls the three tools.'
              : 'A model key is set, so a real model chooses the tool calls.'}
          </p>
          <Chat scripted={scripted} />
        </>
      )}
    </main>
  );
}
