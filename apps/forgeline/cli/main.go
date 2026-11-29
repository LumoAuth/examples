// Forgeline CLI (`forge`) — Northwind Labs internal developer platform client.
//
// Commands:
//
//	forge login                             Sign in with RFC 8628 device flow and cache tokens locally
//	forge deploy <staging|production>       Call the gateway and display the 3-hop token exchange chain
//	forge cleanup                           Run the nightly M2M job (client_credentials, builds:prune only)
//	forge logout                            Revoke cached tokens (RFC 7009) and clear the local cache
//	forge doctor                            Check .env settings and print portal links for missing values
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	defaultBaseURL        = "https://app.lumoauth.dev"
	defaultGatewayURL     = "http://localhost:4100"
	defaultBuildResource  = "https://build.forgeline.example.com"
	defaultTokenCachePath = "~/.forgeline/tokens.json"
	refreshSafetyMargin   = 60 * time.Second
	maxRateLimitAttempts  = 5
)

type cachedSession struct {
	AccessToken  string    `json:"access_token"`
	RefreshToken string    `json:"refresh_token,omitempty"`
	TokenType    string    `json:"token_type,omitempty"`
	Scope        string    `json:"scope,omitempty"`
	ExpiresAt    time.Time `json:"expires_at"`
	UserSub      string    `json:"user_sub,omitempty"`
	UserEmail    string    `json:"user_email,omitempty"`
	ClientID     string    `json:"client_id"`
}

type traceStep struct {
	Hop        string         `json:"hop"`
	Service    string         `json:"service"`
	Action     string         `json:"action"`
	Method     string         `json:"method,omitempty"`
	URL        string         `json:"url,omitempty"`
	Status     int            `json:"status,omitempty"`
	VerifyMode string         `json:"verify_mode,omitempty"`
	Claims     map[string]any `json:"claims,omitempty"`
	Note       string         `json:"note,omitempty"`
	DocsHref   string         `json:"docs_href,omitempty"`
}

type deployResponse struct {
	OK          bool           `json:"ok"`
	Error       string         `json:"error,omitempty"`
	Message     string         `json:"message,omitempty"`
	Permission  string         `json:"permission,omitempty"`
	PortalURL   string         `json:"portal_url,omitempty"`
	Release     map[string]any `json:"release,omitempty"`
	HowThisWork []traceStep    `json:"how_this_works,omitempty"`
}

// m2mTokenCache keeps a client-credentials token in memory until 60s before expiry.
var m2mCache struct {
	token     string
	expiresAt time.Time
}

func main() {
	loadDotEnv()

	if len(os.Args) < 2 {
		printUsage()
		os.Exit(2)
	}

	ctx := context.Background()
	switch os.Args[1] {
	case "login":
		runLogin(ctx, os.Args[2:])
	case "deploy":
		runDeploy(ctx, os.Args[2:])
	case "cleanup":
		runCleanup(ctx, os.Args[2:])
	case "logout":
		runLogout(ctx)
	case "doctor", "status":
		runDoctor()
	case "-h", "--help", "help":
		printUsage()
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q.\n\n", os.Args[1])
		printUsage()
		os.Exit(2)
	}
}

func printUsage() {
	fmt.Println(`forge — Forgeline CLI (Northwind Labs)

Usage:
  forge login [--scopes "..."]            Sign in via RFC 8628 device flow
  forge deploy <staging|production>       Trigger a 3-hop build -> artifact -> deploy release
        [--service checkout-api] [--ref main] [--refresh]
  forge cleanup [--older-than 14d]        Run the nightly M2M build cleanup job
        [--check-scope-refusal]
  forge logout                            Revoke tokens (RFC 7009) and clear local cache
  forge doctor                            Verify required .env settings and portal links`)
}

// ---------------------------------------------------------------------------
// forge doctor — first-run configuration check
// ---------------------------------------------------------------------------

func runDoctor() {
	baseURL := envOr("LUMOAUTH_URL", defaultBaseURL)
	org := strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID"))
	slug := org
	if slug == "" {
		slug = "<org>"
	}
	portal := func(sub string) string {
		return strings.TrimRight(baseURL, "/") + "/orgs/" + slug + "/portal" + sub
	}

	checks := []struct {
		name     string
		purpose  string
		portal   string
		required bool
	}{
		{"LUMOAUTH_ORG_ID", "Sandbox organization slug", portal(""), true},
		{"FORGE_CLI_CLIENT_ID", "Public CLI application (Device Grant + refresh tokens)", portal("/applications"), true},
		{"CLEANUP_CLIENT_ID", "Confidential M2M application for forge cleanup", portal("/applications"), true},
		{"CLEANUP_CLIENT_SECRET", "Client secret for the nightly M2M cleanup application", portal("/applications"), true},
		{"GATEWAY_URL", "Forgeline gateway HTTP address (default http://localhost:4100)", "", false},
	}

	missing := 0
	fmt.Println("Forgeline CLI configuration check:")
	for _, c := range checks {
		val := strings.TrimSpace(os.Getenv(c.name))
		if val != "" {
			fmt.Printf("  [OK]      %s — %s\n", c.name, c.purpose)
			continue
		}
		if c.required {
			missing++
			fmt.Printf("  [MISSING] %s — %s\n", c.name, c.purpose)
			if c.portal != "" {
				fmt.Printf("            Create it in the portal: %s\n", c.portal)
			}
		} else {
			fmt.Printf("  [DEFAULT] %s — %s\n", c.name, c.purpose)
		}
	}

	if missing > 0 {
		fmt.Printf("\n%d required setting(s) missing. Run `npm run seed` from examples/apps/forgeline/ and copy the printed values into .env.\n", missing)
		os.Exit(1)
	}
	fmt.Println("\nAll required CLI settings are present.")
}

// ---------------------------------------------------------------------------
// forge login — RFC 8628 Device Authorization Grant + local token cache
// ---------------------------------------------------------------------------

func postFormJSON(ctx context.Context, endpoint string, form url.Values, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return resp.StatusCode, err
	}
	return resp.StatusCode, nil
}

func runLogin(ctx context.Context, args []string) {
	fs := flag.NewFlagSet("login", flag.ExitOnError)
	scopeFlag := fs.String("scopes", "openid profile email builds:run artifacts:publish deployments:write", "Space-separated scopes to request")
	resourceFlag := fs.String("resource", "", "Optional RFC 8707 resource URI for the initial CLI token")
	_ = fs.Parse(args)

	clientID := requireEnv("FORGE_CLI_CLIENT_ID", "/applications")
	issuer := lumoauth.IssuerFor(envOr("LUMOAUTH_URL", defaultBaseURL), requireEnv("LUMOAUTH_ORG_ID", ""))

	// Step 1: Request a device code (RFC 8628 §3.1).
	form := url.Values{
		"client_id": {clientID},
		"scope":     {strings.TrimSpace(*scopeFlag)},
	}
	if res := strings.TrimSpace(*resourceFlag); res != "" {
		form.Set("resource", res)
	}
	var device struct {
		DeviceCode              string `json:"device_code"`
		UserCode                string `json:"user_code"`
		VerificationURI         string `json:"verification_uri"`
		VerificationURIComplete string `json:"verification_uri_complete"`
		ExpiresIn               int    `json:"expires_in"`
		Interval                int    `json:"interval"`
		Error                   string `json:"error"`
		ErrorDescription        string `json:"error_description"`
	}
	status, err := postFormJSON(ctx, issuer+"/oauth/device_authorization", form, &device)
	if err != nil || status != http.StatusOK || device.DeviceCode == "" {
		fatal("device authorization failed", fmt.Errorf("status=%d error=%s %s (%v)", status, device.Error, device.ErrorDescription, err))
	}

	printTraceStep(1, traceStep{
		Hop:      "cli -> lumoauth",
		Service:  "forge-cli",
		Action:   "Start device authorization grant (RFC 8628)",
		Method:   "POST",
		URL:      issuer + "/oauth/device_authorization",
		Status:   status,
		Note:     fmt.Sprintf("user_code=%s expires_in=%ds interval=%ds", device.UserCode, device.ExpiresIn, device.Interval),
		DocsHref: "https://docs.lumoauth.dev/oauth/device",
	})

	fmt.Printf("\nOpen this address in any browser and enter code %s:\n  %s\n", device.UserCode, device.VerificationURI)
	if device.VerificationURIComplete != "" {
		fmt.Printf("Direct link:\n  %s\n", device.VerificationURIComplete)
	}
	fmt.Printf("Waiting for approval (expires in %d seconds)...\n", device.ExpiresIn)

	// Step 2: Poll the token endpoint until approved, denied, or expired.
	interval := device.Interval
	if interval <= 0 {
		interval = 5
	}
	deadline := time.Now().Add(time.Duration(device.ExpiresIn) * time.Second)
	var tokens struct {
		lumoauth.TokenResponse
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	for {
		if device.ExpiresIn > 0 && time.Now().After(deadline) {
			fmt.Fprintln(os.Stderr, "The device code expired before approval. Run `forge login` again.")
			os.Exit(1)
		}
		time.Sleep(time.Duration(interval) * time.Second)
		tokens.Error = ""
		tokens.ErrorDescription = ""
		status, err := postFormJSON(ctx, issuer+"/oauth/token", url.Values{
			"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
			"device_code": {device.DeviceCode},
			"client_id":   {clientID},
		}, &tokens)
		if err != nil {
			fatal("device token polling failed", err)
		}
		if status == http.StatusOK && tokens.AccessToken != "" {
			break
		}
		switch tokens.Error {
		case "authorization_pending":
			continue
		case "slow_down":
			interval += 5
			fmt.Printf("slow_down: polling every %d seconds now\n", interval)
		case "access_denied":
			fmt.Fprintln(os.Stderr, "Sign-in was denied in the browser.")
			os.Exit(1)
		case "expired_token":
			fmt.Fprintln(os.Stderr, "The device code expired before approval. Run `forge login` again.")
			os.Exit(1)
		default:
			fatal("device sign-in failed", fmt.Errorf("status=%d error=%s %s", status, tokens.Error, tokens.ErrorDescription))
		}
	}

	// Step 3: Read the developer's OIDC UserInfo profile with the LumoAuth Go SDK.
	userClient, err := lumoauth.New(
		lumoauth.WithBaseURL(envOr("LUMOAUTH_URL", defaultBaseURL)),
		lumoauth.WithOrgID(requireEnv("LUMOAUTH_ORG_ID", "")),
		lumoauth.WithAccessToken(tokens.AccessToken),
	)
	if err != nil {
		fatal("could not construct UserInfo client", err)
	}
	profile, err := userClient.Auth.UserInfo(ctx, "")
	if err != nil {
		profile = &lumoauth.UserInfo{}
	}

	session := cachedSession{
		AccessToken:  tokens.AccessToken,
		RefreshToken: tokens.RefreshToken,
		TokenType:    tokens.TokenType,
		Scope:        tokens.Scope,
		ExpiresAt:    time.Now().Add(time.Duration(tokens.ExpiresIn) * time.Second),
		UserSub:      profile.Sub,
		UserEmail:    profile.Email,
		ClientID:     clientID,
	}
	cachePath := tokenFilePath()
	if err := saveSession(cachePath, session); err != nil {
		fatal("could not save token cache", err)
	}

	claims := safeDecodeJWT(tokens.AccessToken)
	printTraceStep(2, traceStep{
		Hop:      "cli -> lumoauth",
		Service:  "forge-cli",
		Action:   "Received access and refresh tokens",
		Method:   "POST",
		URL:      issuer + "/oauth/token",
		Status:   http.StatusOK,
		Claims:   claims,
		Note:     fmt.Sprintf("Saved with 0600 permissions to %s (refresh_token present: %t)", cachePath, tokens.RefreshToken != ""),
		DocsHref: "https://docs.lumoauth.dev/oauth/token",
	})

	who := profile.Email
	if who == "" {
		who = fmt.Sprintf("%v", claims["sub"])
	}
	fmt.Printf("\nSigned in as %s. Access token expires in %d seconds.\n", who, tokens.ExpiresIn)
}

// ---------------------------------------------------------------------------
// forge deploy <staging|production> — calls Gateway and prints 3-hop audit trail
// ---------------------------------------------------------------------------

func runDeploy(ctx context.Context, args []string) {
	if len(args) == 0 || strings.HasPrefix(args[0], "-") {
		fmt.Fprintln(os.Stderr, "Usage: forge deploy <staging|production> [--service checkout-api] [--ref main] [--refresh]")
		os.Exit(2)
	}
	environment := strings.ToLower(strings.TrimSpace(args[0]))
	if environment != "staging" && environment != "production" {
		fmt.Fprintf(os.Stderr, "Environment must be \"staging\" or \"production\" (got %q).\n", environment)
		os.Exit(2)
	}

	fs := flag.NewFlagSet("deploy", flag.ExitOnError)
	serviceName := fs.String("service", "checkout-api", "Service name to build and deploy")
	gitRef := fs.String("ref", "main", "Git branch or commit SHA")
	forceRefresh := fs.Bool("refresh", false, "Force a refresh_token grant before calling the gateway")
	_ = fs.Parse(args[1:])

	cachePath := tokenFilePath()
	session, err := loadSession(cachePath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "No cached CLI session at %s. Run `forge login` first.\n", cachePath)
		os.Exit(1)
	}

	// Refresh the access token automatically via the Go SDK when near expiry.
	if *forceRefresh || time.Now().After(session.ExpiresAt.Add(-refreshSafetyMargin)) {
		if session.RefreshToken == "" {
			fmt.Fprintln(os.Stderr, "Access token expired and no refresh token is cached. Run `forge login`.")
			os.Exit(1)
		}
		client, err := lumoauth.New(
			lumoauth.WithBaseURL(envOr("LUMOAUTH_URL", defaultBaseURL)),
			lumoauth.WithOrgID(requireEnv("LUMOAUTH_ORG_ID", "")),
			lumoauth.WithAccessToken(session.AccessToken),
		)
		if err != nil {
			fatal("could not initialize LumoAuth client for refresh", err)
		}
		issuer, _ := client.Issuer()
		refreshed, err := client.Auth.RefreshToken(ctx, lumoauth.RefreshTokenParams{
			RefreshToken: session.RefreshToken,
			ClientID:     session.ClientID,
		})
		if err != nil {
			fatal("refresh token grant failed (run `forge login` again)", err)
		}
		session.AccessToken = refreshed.AccessToken
		if refreshed.RefreshToken != "" {
			session.RefreshToken = refreshed.RefreshToken
		}
		if refreshed.Scope != "" {
			session.Scope = refreshed.Scope
		}
		session.ExpiresAt = time.Now().Add(time.Duration(refreshed.ExpiresIn) * time.Second)
		if err := saveSession(cachePath, session); err != nil {
			fatal("could not update token cache after refresh", err)
		}
		printTraceStep(0, traceStep{
			Hop:      "cli -> lumoauth",
			Service:  "forge-cli",
			Action:   "Refreshed developer access token (rotating refresh token)",
			Method:   "POST",
			URL:      issuer + "/oauth/token",
			Status:   http.StatusOK,
			Claims:   safeDecodeJWT(session.AccessToken),
			Note:     fmt.Sprintf("New access token expires in %d seconds.", refreshed.ExpiresIn),
			DocsHref: "https://docs.lumoauth.dev/oauth/token#refresh-token-grant",
		})
	}

	gatewayURL := strings.TrimRight(envOr("GATEWAY_URL", defaultGatewayURL), "/")
	payload, _ := json.Marshal(map[string]string{
		"environment": environment,
		"service":     *serviceName,
		"ref":         *gitRef,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, gatewayURL+"/v1/deploy", bytes.NewReader(payload))
	if err != nil {
		fatal("could not build gateway request", err)
	}
	req.Header.Set("Authorization", "Bearer "+session.AccessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fatal("gateway request failed (is the Forgeline stack running via `npm run dev`?)", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(resp.Body)
	var answer deployResponse
	if err := json.Unmarshal(body, &answer); err != nil {
		fmt.Fprintf(os.Stderr, "Gateway answered %d: %s\n", resp.StatusCode, strings.TrimSpace(string(body)))
		os.Exit(1)
	}

	fmt.Printf("\n=== Forgeline deploy (%s / %s@%s) -> HTTP %d ===\n", environment, *serviceName, *gitRef, resp.StatusCode)
	for i, step := range answer.HowThisWork {
		printTraceStep(i+1, step)
	}

	if resp.StatusCode == http.StatusForbidden {
		fmt.Printf("\nREFUSED (403): %s\n", answer.Message)
		if answer.Permission != "" {
			fmt.Printf("Required permission: %s\n", answer.Permission)
		}
		if answer.PortalURL != "" {
			fmt.Printf("Grant the deploy-production role in the portal: %s\n", answer.PortalURL)
		}
		os.Exit(1)
	}
	if resp.StatusCode >= 400 || !answer.OK {
		fmt.Fprintf(os.Stderr, "\nDeploy failed (%d %s): %s\n", resp.StatusCode, answer.Error, answer.Message)
		os.Exit(1)
	}

	if answer.Release != nil {
		pretty, _ := json.MarshalIndent(answer.Release, "", "  ")
		fmt.Printf("\nRelease receipt:\n%s\n", pretty)
	}
}

// ---------------------------------------------------------------------------
// forge cleanup — nightly M2M client_credentials job (`builds:prune` only)
// ---------------------------------------------------------------------------

func runCleanup(ctx context.Context, args []string) {
	fs := flag.NewFlagSet("cleanup", flag.ExitOnError)
	olderThan := fs.String("older-than", "14d", "Age threshold for pruning expired build images")
	checkRefusal := fs.Bool("check-scope-refusal", true, "Also verify that requesting deployments:write is refused")
	_ = fs.Parse(args)

	clientID := requireEnv("CLEANUP_CLIENT_ID", "/applications")
	clientSecret := requireEnv("CLEANUP_CLIENT_SECRET", "/applications")
	buildResource := envOr("BUILD_SERVICE_RESOURCE", defaultBuildResource)
	gatewayURL := strings.TrimRight(envOr("GATEWAY_URL", defaultGatewayURL), "/")
	issuer := lumoauth.IssuerFor(envOr("LUMOAUTH_URL", defaultBaseURL), requireEnv("LUMOAUTH_ORG_ID", ""))

	// Step 1: Obtain an audience-bound client_credentials token with 429 retry handling.
	token, fromCache, err := getCleanupToken(ctx, issuer, clientID, clientSecret, buildResource)
	if err != nil {
		fatal("client_credentials token request failed", err)
	}
	printTraceStep(1, traceStep{
		Hop:      "nightly-job -> lumoauth",
		Service:  "forge-cleanup",
		Action:   "Client credentials grant with RFC 8707 resource indicator",
		Method:   "POST",
		URL:      issuer + "/oauth/token",
		Status:   http.StatusOK,
		Claims:   safeDecodeJWT(token),
		Note:     fmt.Sprintf("scope=builds:prune resource=%s cached=%t", buildResource, fromCache),
		DocsHref: "https://docs.lumoauth.dev/oauth/token#client-credentials-grant",
	})

	// Step 2: Call POST /v1/cleanup on the gateway with the M2M token.
	bodyBytes, _ := json.Marshal(map[string]string{"older_than": *olderThan})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, gatewayURL+"/v1/cleanup", bytes.NewReader(bodyBytes))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fatal("gateway cleanup call failed", err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(resp.Body)

	printTraceStep(2, traceStep{
		Hop:      "nightly-job -> gateway -> build-service",
		Service:  "forge-cleanup",
		Action:   "Prune expired build images",
		Method:   "POST",
		URL:      gatewayURL + "/v1/cleanup",
		Status:   resp.StatusCode,
		Note:     strings.TrimSpace(string(respBody)),
		DocsHref: "https://docs.lumoauth.dev/oauth/resource-indicators",
	})
	if resp.StatusCode >= 400 {
		os.Exit(1)
	}

	// Step 3: Prove least privilege via the Go SDK — deployments:write must be refused.
	if *checkRefusal {
		client, err := lumoauth.New(
			lumoauth.WithBaseURL(envOr("LUMOAUTH_URL", defaultBaseURL)),
			lumoauth.WithOrgID(requireEnv("LUMOAUTH_ORG_ID", "")),
			lumoauth.WithClientCredentials(clientID, clientSecret),
		)
		if err != nil {
			fatal("could not initialize LumoAuth client", err)
		}
		_, err = client.Auth.ClientCredentials(ctx, clientID, clientSecret, "deployments:write")
		if apiErr, ok := lumoauth.AsAPIError(err); ok {
			printTraceStep(3, traceStep{
				Hop:      "nightly-job -> lumoauth",
				Service:  "forge-cleanup",
				Action:   "Verify least privilege (requesting disallowed scope deployments:write)",
				Method:   "POST",
				URL:      issuer + "/oauth/token",
				Status:   apiErr.StatusCode,
				Note:     fmt.Sprintf("Refused as expected with error=%s", apiErr.Code),
				DocsHref: "https://docs.lumoauth.dev/oauth/scopes",
			})
		} else if err != nil {
			fatal("unexpected error testing disallowed scope", err)
		} else {
			fmt.Fprintln(os.Stderr, "WARNING: deployments:write was granted to the cleanup app; restrict its allowed scopes to builds:prune.")
		}
	}
}

func getCleanupToken(ctx context.Context, issuer, clientID, clientSecret, resource string) (string, bool, error) {
	if m2mCache.token != "" && time.Now().Before(m2mCache.expiresAt.Add(-refreshSafetyMargin)) {
		return m2mCache.token, true, nil
	}
	form := url.Values{
		"grant_type": {"client_credentials"},
		"scope":      {"builds:prune"},
		"resource":   {resource},
	}
	for attempt := 1; attempt <= maxRateLimitAttempts; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, issuer+"/oauth/token", strings.NewReader(form.Encode()))
		if err != nil {
			return "", false, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		req.SetBasicAuth(clientID, clientSecret)

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return "", false, err
		}
		var answer struct {
			lumoauth.TokenResponse
			Error            string `json:"error"`
			ErrorDescription string `json:"error_description"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&answer)
		_ = resp.Body.Close()

		if resp.StatusCode == http.StatusOK && answer.AccessToken != "" {
			m2mCache.token = answer.AccessToken
			m2mCache.expiresAt = time.Now().Add(time.Duration(answer.ExpiresIn) * time.Second)
			return m2mCache.token, false, nil
		}
		if resp.StatusCode == http.StatusTooManyRequests && attempt < maxRateLimitAttempts {
			wait := retryAfterDelay(resp.Header.Get("Retry-After"), attempt)
			fmt.Printf("429 Too Many Requests: waiting %.1fs before retry %d/%d...\n", wait.Seconds(), attempt+1, maxRateLimitAttempts)
			time.Sleep(wait)
			continue
		}
		return "", false, fmt.Errorf("token endpoint answered %d (%s: %s)", resp.StatusCode, answer.Error, answer.ErrorDescription)
	}
	return "", false, errors.New("rate limit retries exhausted")
}

// ---------------------------------------------------------------------------
// forge logout — RFC 7009 token revocation + local cache removal
// ---------------------------------------------------------------------------

func runLogout(ctx context.Context) {
	cachePath := tokenFilePath()
	session, err := loadSession(cachePath)
	if err != nil {
		fmt.Printf("No cached session at %s.\n", cachePath)
		return
	}
	client, err := lumoauth.New(
		lumoauth.WithBaseURL(envOr("LUMOAUTH_URL", defaultBaseURL)),
		lumoauth.WithOrgID(requireEnv("LUMOAUTH_ORG_ID", "")),
		lumoauth.WithAccessToken(session.AccessToken),
	)
	if err != nil {
		fatal("could not initialize LumoAuth client for revocation", err)
	}
	issuer, _ := client.Issuer()

	if session.RefreshToken != "" {
		if err := client.Auth.Revoke(ctx, lumoauth.RevokeParams{
			Token:         session.RefreshToken,
			TokenTypeHint: "refresh_token",
			ClientID:      session.ClientID,
		}); err != nil {
			fmt.Fprintf(os.Stderr, "Warning: refresh token revocation returned: %v\n", err)
		}
	}
	if session.AccessToken != "" {
		if err := client.Auth.Revoke(ctx, lumoauth.RevokeParams{
			Token:         session.AccessToken,
			TokenTypeHint: "access_token",
			ClientID:      session.ClientID,
		}); err != nil {
			fmt.Fprintf(os.Stderr, "Warning: access token revocation returned: %v\n", err)
		}
	}
	_ = os.Remove(cachePath)
	printTraceStep(1, traceStep{
		Hop:      "cli -> lumoauth",
		Service:  "forge-cli",
		Action:   "Revoked refresh and access tokens (RFC 7009) and deleted local cache",
		Method:   "POST",
		URL:      issuer + "/oauth/revoke",
		Status:   http.StatusOK,
		Note:     "Removed " + cachePath,
		DocsHref: "https://docs.lumoauth.dev/oauth/token#revoking-a-token",
	})
}

// ---------------------------------------------------------------------------
// Helpers: safe JWT decoding, Retry-After backoff, .env loader, tracer output
// ---------------------------------------------------------------------------

func retryAfterDelay(header string, attempt int) time.Duration {
	wait := time.Duration(1<<(attempt-1)) * time.Second
	if secs, err := strconv.Atoi(strings.TrimSpace(header)); err == nil && secs > 0 {
		wait = time.Duration(secs) * time.Second
	}
	return wait + time.Duration(rand.Float64()*float64(500*time.Millisecond))
}

// safeDecodeJWT extracts non-sensitive header and payload claims for the
// "How this works" output without printing raw bearer strings or signatures.
func safeDecodeJWT(token string) map[string]any {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return map[string]any{"format": "opaque"}
	}
	out := map[string]any{"format": "jwt"}
	if hdrBytes, err := base64.RawURLEncoding.DecodeString(parts[0]); err == nil {
		var hdr map[string]any
		if json.Unmarshal(hdrBytes, &hdr) == nil {
			out["alg"] = hdr["alg"]
			out["typ"] = hdr["typ"]
			out["kid"] = hdr["kid"]
		}
	}
	if payBytes, err := base64.RawURLEncoding.DecodeString(parts[1]); err == nil {
		var pay map[string]any
		if json.Unmarshal(payBytes, &pay) == nil {
			for _, key := range []string{"iss", "sub", "aud", "client_id", "scope", "exp", "act"} {
				if v, ok := pay[key]; ok {
					out[key] = v
				}
			}
		}
	}
	return out
}

func printTraceStep(index int, s traceStep) {
	fmt.Printf("\n[%d] %s — %s\n", index, s.Hop, s.Action)
	if s.Method != "" && s.URL != "" {
		if s.Status > 0 {
			fmt.Printf("    %s %s -> %d\n", s.Method, s.URL, s.Status)
		} else {
			fmt.Printf("    %s %s\n", s.Method, s.URL)
		}
	}
	if s.VerifyMode != "" {
		fmt.Printf("    Verify: %s\n", s.VerifyMode)
	}
	if len(s.Claims) > 0 {
		encoded, _ := json.Marshal(s.Claims)
		fmt.Printf("    Claims: %s\n", encoded)
	}
	if s.Note != "" {
		fmt.Printf("    Note:   %s\n", s.Note)
	}
	if s.DocsHref != "" {
		fmt.Printf("    Docs:   %s\n", s.DocsHref)
	}
}

func tokenFilePath() string {
	raw := envOr("FORGE_TOKEN_FILE", defaultTokenCachePath)
	if strings.HasPrefix(raw, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, raw[2:])
		}
	}
	return raw
}

func saveSession(file string, session cachedSession) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(session, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(file, data, 0o600)
}

func loadSession(file string) (cachedSession, error) {
	var session cachedSession
	data, err := os.ReadFile(file)
	if err != nil {
		return session, err
	}
	err = json.Unmarshal(data, &session)
	return session, err
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func requireEnv(key, portalSuffix string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	baseURL := strings.TrimRight(envOr("LUMOAUTH_URL", defaultBaseURL), "/")
	org := envOr("LUMOAUTH_ORG_ID", "<org>")
	fmt.Fprintf(os.Stderr, "Missing required setting %s.\n", key)
	fmt.Fprintf(os.Stderr, "Open the LumoAuth portal: %s/orgs/%s/portal%s\n", baseURL, org, portalSuffix)
	fmt.Fprintln(os.Stderr, "Or run `forge doctor` to inspect all required settings.")
	os.Exit(1)
	return ""
}

func fatal(msg string, err error) {
	fmt.Fprintf(os.Stderr, "Error: %s: %v\n", msg, err)
	os.Exit(1)
}

// loadDotEnv reads .env from the working directory or parent directory without
// overriding variables that are already set in the process environment.
func loadDotEnv() {
	for _, candidate := range []string{".env", filepath.Join("..", ".env")} {
		file, err := os.Open(candidate)
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(file)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			key, val, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			key = strings.TrimSpace(key)
			val = strings.TrimSpace(val)
			if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
				val = val[1 : len(val)-1]
			}
			if os.Getenv(key) == "" {
				_ = os.Setenv(key, val)
			}
		}
		_ = file.Close()
		return
	}
}
