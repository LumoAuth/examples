// The agent reports what each model call used, and stops when its budget
// is spent.
//
//	go run ./agents/budgets/go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	ctx := context.Background()

	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
	agent, err := lumoauth.NewAgent(lumoauth.AgentConfig{})
	if err != nil {
		log.Fatal(err)
	}

	budget, err := agent.Budget(ctx)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("before: %d of %d tokens used today\n", budget.TokensUsedToday, budget.MaxTokensPerDay)

	// CheckBudget reads the budget that the agent keeps. A report renews it.
	for call := 1; agent.CheckBudget(ctx) == nil; call++ {
		// The model call is here. LumoAuth does not see it, so the agent reports
		// the tokens and the cost that the model provider returned.
		report, err := agent.ReportUsage(ctx, 2000, 0.01)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("model call %d: 2000 tokens reported, %d of %d used\n",
			call, report.Budget.TokensUsedToday, report.Budget.MaxTokensPerDay)
	}
	fmt.Println("the budget is spent, so the agent stops")

	// An agent that goes on is refused by the server: 429 with budget_exceeded.
	_, err = agent.Ask(ctx, "reports:read", nil)
	apiErr, ok := lumoauth.AsAPIError(err)
	if !ok || !errors.Is(err, lumoauth.ErrRateLimited) {
		log.Fatalf("expected a refusal, got: %v", err)
	}
	fmt.Printf("ask reports:read: refused with %v, retry after %.0f seconds\n",
		apiErr.Body.(map[string]any)["error"], apiErr.RetryAfter.Seconds())
}
