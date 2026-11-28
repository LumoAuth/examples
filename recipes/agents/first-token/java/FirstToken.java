// An agent gets a token with its client ID and secret, and reads its own
// identity.
//
//   java -cp "java/lib/*" agents/first-token/java/FirstToken.java

import io.lumoauth.LumoAgent;
import io.lumoauth.model.AgentIdentity;

public class FirstToken {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();

        // The agent asks for no scope, so the token carries all of its capabilities.
        agent.authenticate();
        System.out.println("token scope: " + String.join(" ", agent.tokenScopes()));

        // The agent asks who it is, with its own token.
        AgentIdentity me = agent.identity();
        System.out.printf("agent: %s (%s) in %s%n",
                me.identity().get("agent_id"), me.identity().get("status"), me.identity().get("tenant"));
        System.out.println("capabilities: " + String.join(" ", me.capabilities()));

        // The budget holds the limits of the agent and its usage. An agent stops
        // here when a limit is reached, because the next call would get 429.
        System.out.println("budget spent: " + (agent.budget().exhausted() ? "yes" : "no"));
    }
}
