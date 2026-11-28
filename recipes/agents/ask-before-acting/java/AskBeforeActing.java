// Before each action, the agent asks LumoAuth whether it may do it.
//
//   java -cp "java/lib/*" agents/ask-before-acting/java/AskBeforeActing.java

import io.lumoauth.LumoAgent;
import io.lumoauth.model.AgentAskResult;
import java.util.List;
import java.util.Map;

public class AskBeforeActing {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();

        Map<String, Object> invoice = Map.of("invoice", "INV-7741", "amount", 120);

        for (String action : List.of("invoices:read", "invoices:refund")) {
            // The context describes this one action. LumoAuth passes it to your rules.
            AgentAskResult answer = agent.ask(action, invoice);
            // raw() holds every field of the answer, also the ones without a typed field.
            System.out.printf("%s: %s, decided by %s%n",
                    action, answer.allowed() ? "allowed" : "denied", answer.raw().get("decided_by"));
            System.out.printf("  reason: %s%n", answer.reason());
            if (!answer.allowed()) {
                // The agent stops here. It can show the reason to the person.
                System.out.printf("  audit ID: %s%n", answer.auditId());
            }
        }
    }
}
