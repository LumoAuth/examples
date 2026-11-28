// The agent reports what each model call used, and stops when its budget
// is spent.
//
//   java -cp "java/lib/*" agents/budgets/java/Budget.java

import io.lumoauth.LumoAgent;
import io.lumoauth.errors.LumoAuthRateLimitException;
import io.lumoauth.model.AgentBudget;
import java.time.Duration;

public class Budget {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();

        AgentBudget budget = agent.budget();
        System.out.printf("before: %d of %d tokens used today%n", budget.tokensUsedToday(), budget.maxTokensPerDay());

        for (int call = 1; !budget.exhausted(); call++) {
            // The model call is here. LumoAuth does not see it, so the agent reports
            // the tokens and the cost that the model provider returned.
            budget = agent.reportUsage(2000, 0.01).budget();
            System.out.printf("model call %d: 2000 tokens reported, %d of %d used%n",
                    call, budget.tokensUsedToday(), budget.maxTokensPerDay());
        }
        System.out.println("the budget is spent, so the agent stops");

        // An agent that goes on is refused by the server: 429 with budget_exceeded.
        try {
            agent.ask("reports:read");
        } catch (LumoAuthRateLimitException e) {
            System.out.printf("ask reports:read: refused with %s, retry after %d seconds%n",
                    e.bodyField("error").orElse("?"), e.retryAfter().orElse(Duration.ZERO).toSeconds());
        }
    }
}
