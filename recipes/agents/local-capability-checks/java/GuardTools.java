// The agent reads its capabilities once, then checks each tool without a
// network call.
//
//   java -cp "java/lib/*" agents/local-capability-checks/java/GuardTools.java

import io.lumoauth.LumoAgent;
import io.lumoauth.errors.LumoAuthPermissionDeniedException;
import java.util.LinkedHashMap;
import java.util.Map;

public class GuardTools {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();

        // The only request of the program. The agent keeps the answer.
        System.out.println("capabilities: " + String.join(", ", agent.capabilities()));

        Map<String, String> tools = new LinkedHashMap<>();
        tools.put("refund_invoice", "invoices:refund");
        tools.put("read_customer", "customers:read");
        tools.put("delete_customer", "customers:delete");

        tools.forEach((name, capability) -> {
            try {
                // requireCapability matches as the server does: invoices:* covers invoices:refund.
                agent.requireCapability(capability);
                System.out.println(name + ": ran");
            } catch (LumoAuthPermissionDeniedException e) {
                System.out.println(name + ": refused");
            }
        });
    }
}
