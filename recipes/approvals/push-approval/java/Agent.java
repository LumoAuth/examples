// Before a wire transfer, the agent asks a person on their phone and waits.
//
//   java -cp "java/lib/*" approvals/push-approval/java/Agent.java

import io.lumoauth.LumoAgent;
import io.lumoauth.errors.LumoAuthApprovalDeniedException;
import io.lumoauth.errors.LumoAuthApprovalNotDeliveredException;
import io.lumoauth.errors.LumoAuthApprovalTimeoutException;
import io.lumoauth.model.ApprovalImpact;
import io.lumoauth.model.ApprovalRequest;

import java.util.Map;

public class Agent {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();
        String approver = System.getenv("APPROVER_EMAIL");

        System.out.printf("asking %s on the phone%n", approver);
        String status;
        try {
            // The call waits until the person answers, for 90 seconds at most.
            // It throws for every answer that is not an approval.
            agent.approvals().require(
                    ApprovalRequest.builder("wire-INV-7741", "Wire 4,500 USD to Northwind Labs for INV-7741", approver)
                            .impact(ApprovalImpact.HIGH)
                            // The phone shows each entry as a row.
                            .meta(Map.of("amount", "4,500 USD", "vendor", "Northwind Labs", "invoice", "INV-7741"))
                            .build());
            status = "approved";
        } catch (LumoAuthApprovalDeniedException e) {
            status = e.approval().status();
        } catch (LumoAuthApprovalTimeoutException e) {
            // "pending" after the wait means that nobody answered in time.
            status = e.approval().status();
        } catch (LumoAuthApprovalNotDeliveredException e) {
            // The person has no phone with the LumoAuth app. Nothing waits for an answer.
            status = "not delivered (" + e.reason() + ")";
        }
        System.out.printf("approval: %s%n", status);

        // Only "approved" lets the agent act. Every other answer stops it.
        System.out.println(status.equals("approved") ? "wire: sent" : "wire: not sent");
    }
}
