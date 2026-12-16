// Forgeline CLI (`forge`).
//
//	forge login                         Sign in with a code in the browser (RFC 8628)
//	forge deploy <staging|production>   Deploy, and show what each service received
//	forge cleanup                       Run the nightly job (client credentials, builds:prune)
//	forge logout                        Revoke the tokens (RFC 7009) and delete the cache
//	forge doctor                        Check the settings in .env
//
// The CLI holds no client secret for the developer's sign-in. It starts and
// finishes the sign-in through the gateway, which adds its own credentials.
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
	fmt.Println(`forge: the Forgeline command line

Usage:
  forge login                        Sign in with a code in the browser
  forge deploy <staging|production>  Build, publish and deploy
        [--service checkout-api] [--ref main] [--refresh]
  forge cleanup [--older-than 14d]   Run the nightly job
  forge logout                       Revoke the tokens and delete the local cache
  forge doctor                       Check the settings in .env`)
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
		{"LUMOAUTH_ORG_ID", "Organization slug", portal(""), true},
		{"CLEANUP_CLIENT_ID", "Application of the nightly job", portal("/applications"), true},
		{"CLEANUP_CLIENT_SECRET", "Client secret of the nightly job", portal("/applications"), true},
		{"GATEWAY_URL", "Address of the gateway (default http://localhost:4100)", "", false},
	}

	missing := 0
	fmt.Println("Forgeline CLI configuration check:")
	for _, c := range checks {
		val := strings.TrimSpace(os.Getenv(c.name))
		if val != "" {
			fmt.Printf("  [OK]      %s: %s\n", c.name, c.purpose)
			continue
		}
		if c.required {
			missing++
			fmt.Printf("  [MISSING] %s: %s\n", c.name, c.purpose)
			if c.portal != "" {
				fmt.Printf("            See the portal: %s\n", c.portal)
			}
		} else {
			fmt.Printf("  [DEFAULT] %s: %s\n", c.name, c.purpose)
		}
	}

	if missing > 0 {
		fmt.Printf("\n%d required setting(s) missing. Run `npm run seed` from examples/apps/forgeline/ and copy the printed values into .env.\n", missing)
		os.Exit(1)
	}
	fmt.Println("\nAll required CLI settings are present.")
}

// ---------------------------------------------------------------------------
// forge login: device authorization grant, through the gateway
// ---------------------------------------------------------------------------

type tokenAnswer struct {
	lumoauth.TokenResponse
	Error            string `json:"error"`
	ErrorDescription string `json:"error_description"`
	Message          string `json:"message"`
}

func gatewayURL() string {
	return strings.TrimRight(envOr("GATEWAY_URL", defaultGatewayURL), "/")
}

func postGateway(ctx context.Context, path string, body, out any) (int, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, gatewayURL()+path, bytes.NewReader(payload))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, fmt.Errorf("%w (does `npm run dev` run?)", err)
	}
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return resp.StatusCode, err
	}
	return resp.StatusCode, nil
}

func runLogin(ctx context.Context, args []string) {
	fs := flag.NewFlagSet("login", flag.ExitOnError)
	_ = fs.Parse(args)
	requireEnv("LUMOAUTH_ORG_ID", "")

	var device struct {
		DeviceCode              string `json:"device_code"`
		UserCode                string `json:"user_code"`
		VerificationURI         string `json:"verification_uri"`
		VerificationURIComplete string `json:"verification_uri_complete"`
		ExpiresIn               int    `json:"expires_in"`
		Interval                int    `json:"interval"`
		Error                   string `json:"error"`
		ErrorDescription        string `json:"error_description"`
		Message                 string `json:"message"`
	}
	status, err := postGateway(ctx, "/v1/login/device", map[string]string{}, &device)
	if err != nil {
		fatal("could not start the sign-in", err)
	}
	if status != http.StatusOK || device.DeviceCode == "" {
		fatal("could not start the sign-in", fmt.Errorf("status=%d error=%s %s%s", status, device.Error, device.ErrorDescription, device.Message))
	}
	printTraceStep(1, traceStep{
		Hop:      "cli -> gateway -> lumoauth",
		Service:  "forge-cli",
		Action:   "Started the device authorization grant (RFC 8628)",
		Method:   "POST",
		URL:      gatewayURL() + "/v1/login/device",
		Status:   status,
		Note:     fmt.Sprintf("user_code=%s expires_in=%ds interval=%ds", device.UserCode, device.ExpiresIn, device.Interval),
		DocsHref: "https://docs.lumoauth.dev/oauth/device",
	})

	fmt.Printf("\nOpen this address in a browser and enter the code %s:\n  %s\n", device.UserCode, device.VerificationURI)
	if device.VerificationURIComplete != "" {
		fmt.Printf("Or open the address that contains the code:\n  %s\n", device.VerificationURIComplete)
	}
	fmt.Printf("Waiting for your approval (the code expires in %d seconds)...\n", device.ExpiresIn)

	interval := device.Interval
	if interval <= 0 {
		interval = 5
	}
	deadline := time.Now().Add(time.Duration(device.ExpiresIn) * time.Second)
	var tokens tokenAnswer
	for {
		time.Sleep(time.Duration(interval) * time.Second)
		if time.Now().After(deadline) {
			fmt.Fprintln(os.Stderr, "The code expired. Run `forge login` again.")
			os.Exit(1)
		}
		tokens = tokenAnswer{}
		status, err := postGateway(ctx, "/v1/login/token", map[string]string{"device_code": device.DeviceCode}, &tokens)
		if err != nil {
			fatal("could not ask for the token", err)
		}
		if status == http.StatusOK && tokens.AccessToken != "" {
			break
		}
		switch tokens.Error {
		case "authorization_pending":
		case "slow_down":
			interval += 5
		case "access_denied":
			fmt.Fprintln(os.Stderr, "The sign-in was denied in the browser.")
			os.Exit(1)
		case "expired_token":
			fmt.Fprintln(os.Stderr, "The code expired. Run `forge login` again.")
			os.Exit(1)
		default:
			fatal("the sign-in failed", fmt.Errorf("status=%d error=%s %s%s", status, tokens.Error, tokens.ErrorDescription, tokens.Message))
		}
	}

	client, err := lumoauth.New(
		lumoauth.WithBaseURL(envOr("LUMOAUTH_URL", defaultBaseURL)),
		lumoauth.WithOrgID(requireEnv("LUMOAUTH_ORG_ID", "")),
		lumoauth.WithAccessToken(tokens.AccessToken),
	)
	if err != nil {
		fatal("could not create the LumoAuth client", err)
	}
	profile, err := client.Auth.UserInfo(ctx, "")
	if err != nil {
		fatal("could not read the user profile", err)
	}

	cachePath := tokenFilePath()
	if err := saveSession(cachePath, cachedSession{
		AccessToken:  tokens.AccessToken,
		RefreshToken: tokens.RefreshToken,
		TokenType:    tokens.TokenType,
		Scope:        tokens.Scope,
		ExpiresAt:    time.Now().Add(time.Duration(tokens.ExpiresIn) * time.Second),
		UserSub:      profile.Sub,
		UserEmail:    profile.Email,
	}); err != nil {
		fatal("could not save the token cache", err)
	}

	printTraceStep(2, traceStep{
		Hop:      "cli -> gateway -> lumoauth",
		Service:  "forge-cli",
		Action:   "Received an access token and a refresh token",
		Method:   "POST",
		URL:      gatewayURL() + "/v1/login/token",
		Status:   http.StatusOK,
		Claims:   safeDecodeJWT(tokens.AccessToken),
		Note:     "Saved to " + cachePath + " with file mode 0600",
		DocsHref: "https://docs.lumoauth.dev/oauth/token",
	})
	fmt.Printf("\nSigned in as %s. The access token expires in %d seconds.\n", profile.Email, tokens.ExpiresIn)
}

// refreshSession redeems the refresh token through the gateway. LumoAuth
// answers with a new refresh token, and the old one stops working.
func refreshSession(ctx context.Context, cachePath string, session *cachedSession) {
	if session.RefreshToken == "" {
		fmt.Fprintln(os.Stderr, "The access token expired. Run `forge login`.")
		os.Exit(1)
	}
	var tokens tokenAnswer
	status, err := postGateway(ctx, "/v1/login/refresh", map[string]string{"refresh_token": session.RefreshToken}, &tokens)
	if err != nil {
		fatal("could not refresh the access token", err)
	}
	if status != http.StatusOK || tokens.AccessToken == "" {
		fatal("could not refresh the access token (run `forge login`)", fmt.Errorf("status=%d error=%s %s%s", status, tokens.Error, tokens.ErrorDescription, tokens.Message))
	}
	session.AccessToken = tokens.AccessToken
	if tokens.RefreshToken != "" {
		session.RefreshToken = tokens.RefreshToken
	}
	session.ExpiresAt = time.Now().Add(time.Duration(tokens.ExpiresIn) * time.Second)
	if err := saveSession(cachePath, *session); err != nil {
		fatal("could not save the token cache", err)
	}
	printTraceStep(0, traceStep{
		Hop:      "cli -> gateway -> lumoauth",
		Service:  "forge-cli",
		Action:   "Refreshed the access token and rotated the refresh token",
		Method:   "POST",
		URL:      gatewayURL() + "/v1/login/refresh",
		Status:   http.StatusOK,
		Claims:   safeDecodeJWT(session.AccessToken),
		Note:     fmt.Sprintf("The new access token expires in %d seconds.", tokens.ExpiresIn),
		DocsHref: "https://docs.lumoauth.dev/oauth/token#refresh-token-grant",
	})
}

// ---------------------------------------------------------------------------
// forge deploy <staging|production>: calls the gateway and prints every step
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

	if *forceRefresh || time.Now().After(session.ExpiresAt.Add(-refreshSafetyMargin)) {
		refreshSession(ctx, cachePath, &session)
	}

	payload, _ := json.Marshal(map[string]string{
		"environment": environment,
		"service":     *serviceName,
		"ref":         *gitRef,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, gatewayURL()+"/v1/deploy", bytes.NewReader(payload))
	if err != nil {
		fatal("could not build gateway request", err)
	}
	req.Header.Set("Authorization", "Bearer "+session.AccessToken)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fatal("the gateway did not answer (does `npm run dev` run?)", err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(resp.Body)
	var answer deployResponse
	if err := json.Unmarshal(body, &answer); err != nil {
		fmt.Fprintf(os.Stderr, "Gateway answered %d: %s\n", resp.StatusCode, strings.TrimSpace(string(body)))
		os.Exit(1)
	}

	fmt.Printf("\n=== Deploy %s@%s to %s: HTTP %d ===\n", *serviceName, *gitRef, environment, resp.StatusCode)
	for i, step := range answer.HowThisWork {
		printTraceStep(i+1, step)
	}

	if resp.StatusCode == http.StatusForbidden {
		fmt.Printf("\nREFUSED (403): %s\n", answer.Message)
		if answer.Permission != "" {
			fmt.Printf("Required permission: %s\n", answer.Permission)
		}
		if answer.PortalURL != "" {
			fmt.Printf("Roles in the portal: %s\n", answer.PortalURL)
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
// forge cleanup: the nightly job (client credentials, builds:prune only)
// ---------------------------------------------------------------------------

func runCleanup(ctx context.Context, args []string) {
	fs := flag.NewFlagSet("cleanup", flag.ExitOnError)
	olderThan := fs.String("older-than", "14d", "Prune builds that are older than this")
	_ = fs.Parse(args)

	clientID := requireEnv("CLEANUP_CLIENT_ID", "/applications")
	clientSecret := requireEnv("CLEANUP_CLIENT_SECRET", "/applications")
	buildResource := envOr("BUILD_SERVICE_RESOURCE", defaultBuildResource)
	issuer := lumoauth.IssuerFor(envOr("LUMOAUTH_URL", defaultBaseURL), requireEnv("LUMOAUTH_ORG_ID", ""))

	// Step 1: a token for build-service, with the only scope of the job.
	token, err := getCleanupToken(ctx, issuer, clientID, clientSecret, buildResource)
	if err != nil {
		fatal("could not get a token for the job", err)
	}
	printTraceStep(1, traceStep{
		Hop:      "nightly-job -> lumoauth",
		Service:  "forge-cleanup",
		Action:   "Requested a token with the client credentials grant",
		Method:   "POST",
		URL:      issuer + "/oauth/token",
		Status:   http.StatusOK,
		Claims:   safeDecodeJWT(token),
		Note:     fmt.Sprintf("scope=builds:prune resource=%s", buildResource),
		DocsHref: "https://docs.lumoauth.dev/oauth/token#client-credentials-grant",
	})

	// Step 2: call the gateway with it.
	bodyBytes, _ := json.Marshal(map[string]string{"older_than": *olderThan})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, gatewayURL()+"/v1/cleanup", bytes.NewReader(bodyBytes))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fatal("the gateway did not answer (does `npm run dev` run?)", err)
	}
	defer resp.Body.Close()
	var answer struct {
		Message string      `json:"message"`
		Images  int         `json:"pruned_images"`
		Freed   int         `json:"reclaimed_mb"`
		Steps   []traceStep `json:"how_this_works"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&answer); err != nil {
		fatal("the gateway sent no JSON", err)
	}
	if resp.StatusCode >= 400 {
		fatal("the cleanup was refused", fmt.Errorf("status=%d %s", resp.StatusCode, answer.Message))
	}
	var claims map[string]any
	if len(answer.Steps) > 0 {
		claims = answer.Steps[0].Claims
	}
	printTraceStep(2, traceStep{
		Hop:      "nightly-job -> gateway -> build-service",
		Service:  "forge-cleanup",
		Action:   "Pruned old builds",
		Method:   "POST",
		URL:      gatewayURL() + "/v1/cleanup",
		Status:   resp.StatusCode,
		Claims:   claims,
		Note:     fmt.Sprintf("Pruned %d images and freed %d MB (sample numbers).", answer.Images, answer.Freed),
		DocsHref: "https://docs.lumoauth.dev/oauth/resource-indicators",
	})

	// Step 3: the application of the job has one scope, so any other is refused.
	client, err := lumoauth.New(
		lumoauth.WithBaseURL(envOr("LUMOAUTH_URL", defaultBaseURL)),
		lumoauth.WithOrgID(requireEnv("LUMOAUTH_ORG_ID", "")),
		lumoauth.WithClientCredentials(clientID, clientSecret),
	)
	if err != nil {
		fatal("could not create the LumoAuth client", err)
	}
	_, err = client.Auth.ClientCredentials(ctx, clientID, clientSecret, "deployments:write")
	if err == nil {
		fatal("the job received the scope deployments:write", errors.New("remove every scope except builds:prune from its application"))
	}
	apiErr, ok := lumoauth.AsAPIError(err)
	if !ok {
		fatal("could not ask for the scope deployments:write", err)
	}
	printTraceStep(3, traceStep{
		Hop:      "nightly-job -> lumoauth",
		Service:  "forge-cleanup",
		Action:   "Asked for the scope deployments:write, which the job may not have",
		Method:   "POST",
		URL:      issuer + "/oauth/token",
		Status:   apiErr.StatusCode,
		Note:     fmt.Sprintf("Refused with error=%s", apiErr.Code),
		DocsHref: "https://docs.lumoauth.dev/oauth/scopes",
	})
}

func getCleanupToken(ctx context.Context, issuer, clientID, clientSecret, resource string) (string, error) {
	form := url.Values{
		"grant_type": {"client_credentials"},
		"scope":      {"builds:prune"},
		"resource":   {resource},
	}
	for attempt := 1; attempt <= maxRateLimitAttempts; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, issuer+"/oauth/token", strings.NewReader(form.Encode()))
		if err != nil {
			return "", err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		req.SetBasicAuth(clientID, clientSecret)

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return "", err
		}
		var answer struct {
			lumoauth.TokenResponse
			Error            string `json:"error"`
			ErrorDescription string `json:"error_description"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&answer)
		_ = resp.Body.Close()

		if resp.StatusCode == http.StatusOK && answer.AccessToken != "" {
			return answer.AccessToken, nil
		}
		if resp.StatusCode == http.StatusTooManyRequests && attempt < maxRateLimitAttempts {
			wait := retryAfterDelay(resp.Header.Get("Retry-After"), attempt)
			fmt.Printf("429 Too Many Requests: waiting %.1fs before retry %d/%d...\n", wait.Seconds(), attempt+1, maxRateLimitAttempts)
			time.Sleep(wait)
			continue
		}
		return "", fmt.Errorf("token endpoint answered %d (%s: %s)", resp.StatusCode, answer.Error, answer.ErrorDescription)
	}
	return "", errors.New("rate limit retries exhausted")
}

// ---------------------------------------------------------------------------
// forge logout: revoke (RFC 7009), then delete the cache
// ---------------------------------------------------------------------------

func runLogout(ctx context.Context) {
	cachePath := tokenFilePath()
	session, err := loadSession(cachePath)
	if err != nil {
		fmt.Printf("There is no session at %s.\n", cachePath)
		return
	}
	var answer struct {
		Message string `json:"message"`
	}
	status, err := postGateway(ctx, "/v1/logout", map[string]string{"refresh_token": session.RefreshToken}, &answer)
	if err != nil {
		fatal("could not revoke the tokens, so the session stays in the cache", err)
	}
	if status != http.StatusOK {
		fatal("could not revoke the tokens, so the session stays in the cache", fmt.Errorf("status=%d %s", status, answer.Message))
	}
	if err := os.Remove(cachePath); err != nil {
		fatal("could not delete the token cache", err)
	}
	printTraceStep(1, traceStep{
		Hop:      "cli -> gateway -> lumoauth",
		Service:  "forge-cli",
		Action:   "Revoked the sign-in and deleted the local cache",
		Method:   "POST",
		URL:      gatewayURL() + "/v1/logout",
		Status:   status,
		Note:     "Every access token of this sign-in ends with the refresh token.",
		DocsHref: "https://docs.lumoauth.dev/oauth/token#revoking-a-token",
	})
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func retryAfterDelay(header string, attempt int) time.Duration {
	wait := time.Duration(1<<(attempt-1)) * time.Second
	if secs, err := strconv.Atoi(strings.TrimSpace(header)); err == nil && secs > 0 {
		wait = time.Duration(secs) * time.Second
	}
	return wait + time.Duration(rand.Float64()*float64(500*time.Millisecond))
}

// safeDecodeJWT returns a few claims to print. It never returns the token.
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
	fmt.Printf("\n[%d] %s: %s\n", index, s.Hop, s.Action)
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
	// WriteFile keeps the mode of a file that exists, so write a new one.
	tmp := file + ".tmp"
	_ = os.Remove(tmp)
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, file)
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
