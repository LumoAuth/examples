// An agent exchanges the token of a person for a token in which it acts for
// that person.
//
//   java -cp "java/lib/*" delegation/act-for-a-user/java/ActForUser.java

import io.lumoauth.LumoAgent;
import io.lumoauth.resources.DelegationResource;

import java.util.List;

public class ActForUser {
    public static void main(String[] args) {
        String calendarApi = System.getenv().getOrDefault("CALENDAR_API_URL", "https://calendar.example.com");

        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();

        // The token that your app received when the person signed in and allowed calendar:read.
        String userToken = System.getenv("USER_ACCESS_TOKEN");

        // The person is the subject, the agent is the actor. The scope can only
        // shrink, and the resource names the API that will receive the token.
        String token = agent.delegation()
                .exchangeForResource(userToken, agent.accessToken(), calendarApi, List.of("calendar:read"))
                .accessToken();

        // What the calendar API reads after it has verified the token.
        System.out.printf("subject: %s (the person)%n", DelegationResource.tokenSubject(token).orElseThrow());
        System.out.printf("actor: %s (the agent)%n", DelegationResource.parseActorChain(token).get(0));
    }
}
