// A parent agent acts for a person, and hands part of the work to a
// sub-agent with fewer rights. The token of the sub-agent records the chain.
//
//   java -cp "java/lib/*" delegation/sub-agents/java/Delegate.java

import io.lumoauth.DelegationChain;
import io.lumoauth.LumoAgent;
import io.lumoauth.errors.LumoAuthApiException;
import io.lumoauth.resources.DelegationResource;

import java.util.List;

public class Delegate {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent planner = LumoAgent.fromEnvironment();
        LumoAgent finder = LumoAgent.builder()
                .clientId(System.getenv("SUB_AGENT_CLIENT_ID"))
                .clientSecret(System.getenv("SUB_AGENT_CLIENT_SECRET"))
                .build();

        // The parent acts for the person, with both scopes that the person allowed.
        DelegationChain chain = new DelegationChain(planner, null);
        chain.setUserToken("jordan", System.getenv("USER_ACCESS_TOKEN"));
        chain.exchange("jordan", "calendar:read", "calendar:write");

        // The sub-agent sends its own token to the parent. The parent passes on
        // only the scope that the work needs.
        String finderToken = finder.accessToken();
        String token = chain.delegateToSubAgent("jordan", finderToken, "calendar:read");
        System.out.printf("subject: %s (the person)%n", DelegationResource.tokenSubject(token).orElseThrow());
        // The actors, from the agent that acts now back to the first one.
        System.out.printf("chain: %s%n", String.join(", ", chain.actorChain(token)));

        // More than the sub-agent may do, or more than the parent holds: LumoAuth refuses.
        for (String scope : List.of("calendar:write", "contacts:read")) {
            try {
                chain.delegateToSubAgent("jordan", finderToken, scope);
                System.out.printf("%s for the sub-agent: granted%n", scope);
            } catch (LumoAuthApiException error) {
                System.out.printf("%s for the sub-agent: refused (%s)%n", scope, error.code());
            }
        }
    }
}
