// Run a batch of permission checks, and wait each time that LumoAuth answers
// 429 Too Many Requests.
//
//	go run ./operations/rate-limits/go
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"os"
	"strconv"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

func main() {
	// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
	client, err := lumoauth.New()
	if err != nil {
		log.Fatal(err)
	}

	calls := 20
	if value := os.Getenv("CALLS"); value != "" {
		if calls, err = strconv.Atoi(value); err != nil {
			log.Fatal(err)
		}
	}
	const maxAttempts = 5

	ctx := context.Background()
	answered, waits := 0, 0
	for call := 1; call <= calls; call++ {
		for attempt := 1; attempt <= maxAttempts; attempt++ {
			// users.view is a built-in permission, so the batch needs no role.
			_, err := client.Permissions.Check(ctx, "users.view", &lumoauth.CheckOptions{UserID: os.Getenv("USER_ID")})
			if err == nil {
				answered++
				break
			}
			// Any other error is not a reason to wait.
			apiErr, ok := lumoauth.AsAPIError(err)
			if !ok || !errors.Is(err, lumoauth.ErrRateLimited) {
				log.Fatal(err)
			}
			if attempt == maxAttempts {
				fmt.Printf("call %d: still 429 after %d attempts\n", call, maxAttempts)
				break
			}
			// RetryAfter is how long LumoAuth asks you to wait, 0 when the
			// answer had no Retry-After. Then wait 1, 2, 4, 8 seconds. The
			// random part stops many clients from trying again at the same moment.
			told := "no Retry-After"
			wait := time.Duration(1<<(attempt-1)) * time.Second
			if apiErr.RetryAfter > 0 {
				told = fmt.Sprintf("Retry-After %g s", apiErr.RetryAfter.Seconds())
				wait = apiErr.RetryAfter
			}
			wait += time.Duration(rand.Float64() * float64(500*time.Millisecond))
			waits++
			fmt.Printf("call %d: 429, %s, waiting %.1f s\n", call, told, wait.Seconds())
			time.Sleep(wait)
		}
	}

	fmt.Printf("%d of %d calls answered, %d waits\n", answered, calls, waits)
	if answered < calls {
		os.Exit(1)
	}
}
