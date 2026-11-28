// An agent asks a person for a permission that it lacks, for one task.
//
//   java -cp "java/lib/*" approvals/just-in-time-permission/java/Agent.java

import io.lumoauth.JitContext;
import io.lumoauth.LumoAgent;
import io.lumoauth.model.CreateTaskRequest;
import io.lumoauth.model.JitRequest;
import io.lumoauth.model.JitTask;

import java.util.List;
import java.util.Map;

public class Agent {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();
        JitContext jit = new JitContext(agent);

        // A task is the frame of the permission: the token works for this task only.
        JitTask task = jit.createTask(CreateTaskRequest.named("Pay invoice INV-7741").type("finance"));
        System.out.printf("task: %s%n", task.taskId());

        // The agent may read invoices. Approval is outside its capabilities, so a
        // person decides. The call waits for the decision, for 5 minutes at most.
        System.out.println("request: waiting for a person");
        JitRequest request = jit.requestPermission(
                Map.of("type", "invoices", "actions", List.of("approve"), "identifier", "INV-7741"),
                JitContext.RequestOptions.justification("The vendor Northwind Labs asked for payment of INV-7741."));
        System.out.printf("request: %s%n", request.status());

        if (request.approved()) {
            // The token carries exactly the approved detail. Send it to the API that approves invoices.
            String token = jit.token(request.requestId());
            System.out.printf("token: %s… valid for %d seconds%n", token.substring(0, 12), request.grantedTtl());
        }

        // The end of the task ends the permission: LumoAuth revokes the token.
        jit.completeTask();
        System.out.println("task: completed");
    }
}
