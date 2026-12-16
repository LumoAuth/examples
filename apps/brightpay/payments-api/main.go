package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const (
	sessionCookieName = "brightpay_session"
	// visitorCookieName marks the browser before anybody signs in. It binds a
	// sign-in to the browser that started it, and it selects the panel's steps.
	visitorCookieName = "brightpay_visitor"

	signInLifetime  = 10 * time.Minute // a pushed request expires after the same time
	sessionLifetime = time.Hour
	maxBodyBytes    = 64 << 10
)

type Config struct {
	Port                 string
	LumoAuthURL          string
	OrgID                string
	APIKey               string
	FAPIClientID         string
	FAPIClientKeyID      string
	FAPIClientKeyFile    string
	FAPIClientPrivateKey string
	CIBAClientID         string
	FAPIRedirectURI      string
	ResourceURI          string
	SelfBaseURL          string
	WebOrigin            string
	StepUpThresholdCents int64
	StepUpMaxAgeSeconds  int64
}

type MissingSetting struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	PortalURL   string `json:"portalUrl"`
}

// PendingAuth stores PKCE and step-up context while the browser completes hosted sign-in.
type PendingAuth struct {
	State          string
	VisitorID      string
	StepUpSubject  string // the signed-in customer, when this is a step-up
	CodeVerifier   string
	DPoP           *lumoauth.DPoPSigner
	PendingPayment *PaymentRequest
	ACRValues      string
	MaxAge         int
	CreatedAt      time.Time
}

// UserSession holds the customer's server-side DPoP keypair and FAPI 2.0 tokens.
// Neither the FAPI private key nor the session DPoP private key ever leaves the server.
type UserSession struct {
	ID           string
	DPoP         *lumoauth.DPoPSigner
	AccessToken  string
	RefreshToken string
	IDToken      string
	Scope        string
	ExpiresAt    time.Time
	Subject      string
	Email        string
	Name         string
	ACR          string
	AMR          []string
	AuthTime     int64
	CreatedAt    time.Time
	// PendingPayment waits for the browser after a step-up. It stays on the
	// server, so a link cannot put a payment of its own in front of the customer.
	PendingPayment *PaymentRequest
}

// Account is the fictional bank account of one customer.
type Account struct {
	BalanceCents int64
	Payments     []PaymentRecord
}

type PaymentRequest struct {
	Payee       string `json:"payee"`
	Reference   string `json:"reference"`
	AmountCents int64  `json:"amountCents"`
}

type PaymentRecord struct {
	ID          string   `json:"id"`
	Payee       string   `json:"payee"`
	Reference   string   `json:"reference"`
	AmountCents int64    `json:"amountCents"`
	Currency    string   `json:"currency"`
	Channel     string   `json:"channel"` // "web-fapi2" | "call-centre-ciba"
	Subject     string   `json:"subject"`
	ACR         string   `json:"acr,omitempty"`
	AMR         []string `json:"amr,omitempty"`
	DPoPJKT     string   `json:"dpopJkt,omitempty"`
	Status      string   `json:"status"`
	CreatedAt   string   `json:"createdAt"`
}

type Server struct {
	cfg     Config
	issuer  string
	fapi    *FAPIClient
	guard   *DPoPGuard
	traces  *TraceStore
	missing []MissingSetting

	mu         sync.RWMutex
	pending    map[string]*PendingAuth
	sessions   map[string]*UserSession
	accounts   map[string]*Account // by subject (`sub`)
	settled    map[string]int64    // `jti` of spent CIBA tokens, with their expiry
	paymentSeq int

	refreshMu sync.Mutex
}

func loadConfig() Config {
	port := envOr("PORT", envOr("PAYMENTS_API_PORT", "8080"))
	threshold, _ := strconv.ParseInt(envOr("STEP_UP_THRESHOLD_CENTS", "50000"), 10, 64)
	if threshold <= 0 {
		threshold = 50000
	}
	maxAge, _ := strconv.ParseInt(envOr("STEP_UP_MAX_AGE_SECONDS", "300"), 10, 64)
	if maxAge <= 0 {
		maxAge = 300
	}
	return Config{
		Port:                 port,
		LumoAuthURL:          strings.TrimRight(envOr("LUMOAUTH_URL", "https://app.lumoauth.dev"), "/"),
		OrgID:                strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID")),
		APIKey:               strings.TrimSpace(os.Getenv("LUMOAUTH_API_KEY")),
		FAPIClientID:         strings.TrimSpace(os.Getenv("FAPI_CLIENT_ID")),
		FAPIClientKeyID:      strings.TrimSpace(os.Getenv("FAPI_CLIENT_KEY_ID")),
		FAPIClientKeyFile:    envOr("FAPI_CLIENT_KEY_FILE", "./.keys/brightpay-fapi.pem"),
		FAPIClientPrivateKey: strings.TrimSpace(os.Getenv("FAPI_CLIENT_PRIVATE_KEY")),
		CIBAClientID:         strings.TrimSpace(os.Getenv("CIBA_CLIENT_ID")),
		FAPIRedirectURI:      envOr("FAPI_REDIRECT_URI", "http://localhost:"+port+"/auth/callback"),
		ResourceURI:          envOr("PAYMENTS_API_RESOURCE", "https://payments.brightpay.example.test"),
		SelfBaseURL:          strings.TrimRight(envOr("PAYMENTS_API_INTERNAL_URL", "http://127.0.0.1:"+port), "/"),
		WebOrigin:            strings.TrimRight(envOr("WEB_ORIGIN", "http://localhost:5173"), "/"),
		StepUpThresholdCents: threshold,
		StepUpMaxAgeSeconds:  maxAge,
	}
}

func newServer(cfg Config) *Server {
	traces := NewTraceStore(100)
	portalSlug := cfg.OrgID
	if portalSlug == "" {
		portalSlug = "<org>"
	}
	portalBase := fmt.Sprintf("%s/orgs/%s/portal", cfg.LumoAuthURL, portalSlug)

	var missing []MissingSetting
	if cfg.OrgID == "" || cfg.OrgID == "your-sandbox-org" {
		missing = append(missing, MissingSetting{
			Name:        "LUMOAUTH_ORG_ID",
			Description: "Slug of your LumoAuth sandbox organization.",
			PortalURL:   cfg.LumoAuthURL,
		})
	}
	if cfg.FAPIClientID == "" {
		missing = append(missing, MissingSetting{
			Name:        "FAPI_CLIENT_ID",
			Description: "Client ID of the Brightpay Web FAPI 2.0 application (created by npm run seed).",
			PortalURL:   portalBase + "/applications",
		})
	}
	pemData, pemErr := loadKeyPEM(cfg.FAPIClientPrivateKey, cfg.FAPIClientKeyFile)
	if pemErr != nil {
		missing = append(missing, MissingSetting{
			Name:        "FAPI_CLIENT_KEY_FILE",
			Description: "EC P-256 private key PEM generated by npm run seed for private_key_jwt and JAR request objects.",
			PortalURL:   portalBase + "/applications",
		})
	}

	issuer := ""
	if cfg.OrgID != "" {
		issuer = lumoauth.IssuerFor(cfg.LumoAuthURL, cfg.OrgID)
	}

	var fapiClient *FAPIClient
	if len(missing) == 0 && issuer != "" {
		var err error
		fapiClient, err = NewFAPIClient(issuer, cfg.FAPIClientID, cfg.FAPIClientKeyID, pemData, cfg.FAPIRedirectURI, cfg.ResourceURI, traces)
		if err != nil {
			log.Printf("warning: FAPI client disabled: %v", err)
			missing = append(missing, MissingSetting{
				Name:        "FAPI_CLIENT_KEY_FILE",
				Description: fmt.Sprintf("Failed to load FAPI signing key: %v", err),
				PortalURL:   portalBase + "/applications",
			})
		}
	}

	var guard *DPoPGuard
	if issuer != "" {
		guard = NewDPoPGuard(issuer, cfg.ResourceURI, traces)
	}

	return &Server{
		cfg:        cfg,
		issuer:     issuer,
		fapi:       fapiClient,
		guard:      guard,
		traces:     traces,
		missing:    missing,
		pending:    map[string]*PendingAuth{},
		sessions:   map[string]*UserSession{},
		accounts:   map[string]*Account{},
		settled:    map[string]int64{},
		paymentSeq: 1001,
	}
}

// account returns the account of a customer and opens it on first use, with a
// fictional balance and one old payment. The caller holds s.mu for writing.
func (s *Server) account(subject string) *Account {
	if acc, ok := s.accounts[subject]; ok {
		return acc
	}
	acc := &Account{
		BalanceCents: 485000,
		Payments: []PaymentRecord{{
			ID:          "pay-1001",
			Payee:       "Northwind Broadband",
			Reference:   "INV-2026-104",
			AmountCents: 6400,
			Currency:    "USD",
			Channel:     "web-fapi2",
			Subject:     subject,
			Status:      "settled",
			CreatedAt:   time.Now().UTC().Add(-48 * time.Hour).Format(time.RFC3339),
		}},
	}
	s.accounts[subject] = acc
	return acc
}

// accountView returns a copy that is safe to use without the lock.
func (s *Server) accountView(subject string) (int64, []PaymentRecord) {
	s.mu.Lock()
	defer s.mu.Unlock()
	acc := s.account(subject)
	return acc.BalanceCents, append([]PaymentRecord(nil), acc.Payments...)
}

// settle books one payment and returns the record and the new balance.
func (s *Server) settle(record PaymentRecord) (PaymentRecord, int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.paymentSeq++
	record.ID = fmt.Sprintf("pay-%d", s.paymentSeq)
	record.Currency = "USD"
	record.Status = "settled"
	record.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	acc := s.account(record.Subject)
	acc.BalanceCents -= record.AmountCents
	acc.Payments = append([]PaymentRecord{record}, acc.Payments...)
	return record, acc.BalanceCents
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("GET /auth/callback", s.handleAuthCallback)
	mux.HandleFunc("GET /auth/step-up", s.handleStepUp)

	// FAPI 2.0 backend of the Vue app. The browser holds only cookies here, so
	// every route that changes something checks the Origin header.
	bff := func(pattern string, h http.HandlerFunc) {
		mux.Handle(pattern, s.webOriginOnly(h))
	}
	bff("GET /api/config", s.handleConfig)
	bff("GET /api/trace", s.handleGetTrace)
	bff("DELETE /api/trace", s.handleClearTrace)
	bff("GET /api/audit-events", s.handleAuditEvents)
	bff("POST /api/auth/start", s.handleAuthStart)
	bff("GET /api/session", s.handleSession)
	bff("POST /api/auth/logout", s.handleLogout)
	bff("POST /api/bff/pay", s.handleBffPay)
	bff("POST /api/bff/stolen-token", s.handleStolenToken)
	bff("POST /api/bff/replay-test", s.handleReplayTest)
	bff("POST /api/bff/introspect", s.handleIntrospect)

	mux.HandleFunc("OPTIONS /api/", s.handlePreflight)

	// Strictly protected Payments API resource endpoints (DPoP required + replay check).
	protect := func(clientID, scope string, h http.HandlerFunc) http.Handler {
		if s.guard == nil {
			return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{
					"error":             "not_configured",
					"error_description": "Set LUMOAUTH_ORG_ID and run npm run seed before calling the Payments API.",
				})
			})
		}
		return s.guard.Middleware(requireGrant(clientID, scope, h))
	}
	mux.Handle("GET /api/payments/account", protect(s.cfg.FAPIClientID, "payments:read", s.handleAccount))
	mux.Handle("GET /api/payments", protect(s.cfg.FAPIClientID, "payments:read", s.handleListPayments))
	mux.Handle("POST /api/payments", protect(s.cfg.FAPIClientID, "payments:write", s.handleCreatePayment))

	// The call-centre console settles here with the token of an approved CIBA request.
	mux.Handle("POST /api/payments/ciba-settle", protect(s.cfg.CIBAClientID, "payments:write", s.handleCIBASettle))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
		mux.ServeHTTP(w, r)
	})
}

// webOriginOnly serves the Brightpay web app and no other site. It answers CORS
// for WEB_ORIGIN alone and refuses a state-changing request from another origin.
// SameSite cookies do not replace this check: every port of localhost is the same site.
func (s *Server) webOriginOnly(next http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		allowed := r.Header.Get("Origin") == s.cfg.WebOrigin
		w.Header().Add("Vary", "Origin")
		w.Header().Set("Cache-Control", "no-store")
		if allowed {
			w.Header().Set("Access-Control-Allow-Origin", s.cfg.WebOrigin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Expose-Headers", "WWW-Authenticate")
		}
		if r.Method != http.MethodGet && !allowed {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error":             "origin_not_allowed",
				"error_description": "Only the Brightpay web app may send this request.",
			})
			return
		}
		next(w, r.WithContext(withVisitor(r.Context(), s.visitorID(w, r))))
	})
}

// handlePreflight answers the CORS preflight of the web app.
func (s *Server) handlePreflight(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") == s.cfg.WebOrigin {
		w.Header().Add("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Origin", s.cfg.WebOrigin)
		w.Header().Set("Access-Control-Allow-Credentials", "true")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE")
	}
	w.WriteHeader(http.StatusNoContent)
}

// visitorID reads the browser's cookie and sets a new one when there is none.
func (s *Server) visitorID(w http.ResponseWriter, r *http.Request) string {
	if cookie, err := r.Cookie(visitorCookieName); err == nil && len(cookie.Value) >= 32 {
		return cookie.Value
	}
	id := randomBase64URL(24)
	s.setCookie(w, visitorCookieName, id, 24*time.Hour)
	return id
}

// setCookie writes an HttpOnly cookie. A negative lifetime removes it.
func (s *Server) setCookie(w http.ResponseWriter, name, value string, lifetime time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		Secure:   strings.HasPrefix(s.cfg.FAPIRedirectURI, "https://"),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(lifetime / time.Second),
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":     "ok",
		"service":    "brightpay-payments-api",
		"configured": len(s.missing) == 0,
		"resource":   s.cfg.ResourceURI,
	})
}

func (s *Server) handleConfig(w http.ResponseWriter, _ *http.Request) {
	portalSlug := s.cfg.OrgID
	if portalSlug == "" {
		portalSlug = "<org>"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"configured":           len(s.missing) == 0,
		"missing":              s.missing,
		"lumoAuthUrl":          s.cfg.LumoAuthURL,
		"orgId":                s.cfg.OrgID,
		"issuer":               s.issuer,
		"fapiClientId":         s.cfg.FAPIClientID,
		"resource":             s.cfg.ResourceURI,
		"stepUpThresholdCents": s.cfg.StepUpThresholdCents,
		"stepUpMaxAgeSeconds":  s.cfg.StepUpMaxAgeSeconds,
		"portalUrl":            fmt.Sprintf("%s/orgs/%s/portal", s.cfg.LumoAuthURL, portalSlug),
		"siemPortalUrl":        fmt.Sprintf("%s/orgs/%s/portal/integrations/log-sinks", s.cfg.LumoAuthURL, portalSlug),
	})
}

func (s *Server) handleGetTrace(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"steps": s.traces.List(visitorFrom(r.Context()))})
}

func (s *Server) handleClearTrace(w http.ResponseWriter, r *http.Request) {
	s.traces.Clear(visitorFrom(r.Context()))
	writeJSON(w, http.StatusOK, map[string]any{"cleared": true})
}

func (s *Server) handleAuthStart(w http.ResponseWriter, r *http.Request) {
	if s.fapi == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"error":   "not_configured",
			"missing": s.missing,
		})
		return
	}

	var reqBody struct {
		ACRValues      string          `json:"acr_values"`
		MaxAge         int             `json:"max_age"`
		PendingPayment *PaymentRequest `json:"pending_payment"`
	}
	_ = json.NewDecoder(r.Body).Decode(&reqBody)

	flow := &PendingAuth{
		VisitorID:      visitorFrom(r.Context()),
		PendingPayment: reqBody.PendingPayment,
		ACRValues:      reqBody.ACRValues,
		MaxAge:         reqBody.MaxAge,
		CreatedAt:      time.Now(),
	}

	// Reuse the session's DPoP keypair when stepping up an active session, or generate a new one.
	sess := s.currentSession(r)
	if sess != nil {
		flow.DPoP = sess.DPoP
		flow.StepUpSubject = sess.Subject
	} else {
		dpop, err := lumoauth.NewDPoPSigner()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		flow.DPoP = dpop
	}

	// A sign-in that is older than max_age must be repeated. End the LumoAuth session
	// first, and push the request when the browser comes back to /auth/step-up. The
	// customer then signs in again with the pushed request.
	if sess != nil && flow.MaxAge > 0 && time.Now().Unix()-sess.AuthTime > int64(flow.MaxAge) {
		flow.State = randomBase64URL(24)
		s.addPending(flow)
		writeJSON(w, http.StatusOK, map[string]any{
			"authorizeUrl": s.fapi.EndSessionURL(sess.IDToken, s.stepUpURL(), flow.State),
		})
		return
	}

	pushed, err := s.push(r.Context(), flow)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "par_failed", "error_description": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authorizeUrl": pushed.AuthorizeURL})
}

// handleStepUp continues a step-up after LumoAuth ended the old session.
func (s *Server) handleStepUp(w http.ResponseWriter, r *http.Request) {
	visitorID := ""
	if cookie, err := r.Cookie(visitorCookieName); err == nil {
		visitorID = cookie.Value
	}
	flow := s.takePending(r.URL.Query().Get("state"), visitorID)
	if flow == nil || s.fapi == nil {
		s.signInFailed(w, r, "unknown_sign_in")
		return
	}
	pushed, err := s.push(withVisitor(r.Context(), visitorID), flow)
	if err != nil {
		s.signInFailed(w, r, "par_failed")
		return
	}
	http.Redirect(w, r, pushed.AuthorizeURL, http.StatusFound)
}

// stepUpURL is the post-logout address of the step-up, next to the callback.
func (s *Server) stepUpURL() string {
	return strings.TrimSuffix(s.cfg.FAPIRedirectURI, "/auth/callback") + "/auth/step-up"
}

// push sends the authorization request to LumoAuth and remembers the sign-in.
func (s *Server) push(ctx context.Context, flow *PendingAuth) (*PARStartResult, error) {
	pushed, err := s.fapi.StartPAR(ctx, flow.DPoP, flow.ACRValues, flow.MaxAge)
	if err != nil {
		return nil, err
	}
	flow.State = pushed.State
	flow.CodeVerifier = pushed.CodeVerifier
	s.addPending(flow)
	return pushed, nil
}

func (s *Server) addPending(flow *PendingAuth) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for state, old := range s.pending {
		if time.Since(old.CreatedAt) > signInLifetime {
			delete(s.pending, state)
		}
	}
	s.pending[flow.State] = flow
}

// takePending returns a sign-in once, and only to the browser that started it.
// Otherwise somebody could send a customer a link that signs them in to another
// person's account.
func (s *Server) takePending(state, visitorID string) *PendingAuth {
	s.mu.Lock()
	defer s.mu.Unlock()
	flow := s.pending[state]
	if flow == nil || visitorID == "" || flow.VisitorID != visitorID || time.Since(flow.CreatedAt) > signInLifetime {
		return nil
	}
	delete(s.pending, state)
	return flow
}

// signInFailed sends the browser back to the web app with a short error code.
// The details are in the "How this works" panel, not in the address.
func (s *Server) signInFailed(w http.ResponseWriter, r *http.Request, code string) {
	http.Redirect(w, r, s.cfg.WebOrigin+"/?auth_error="+url.QueryEscape(code), http.StatusFound)
}

func (s *Server) handleAuthCallback(w http.ResponseWriter, r *http.Request) {
	if s.fapi == nil {
		http.Error(w, "Payments API is not configured", http.StatusServiceUnavailable)
		return
	}
	visitorID := ""
	if cookie, err := r.Cookie(visitorCookieName); err == nil {
		visitorID = cookie.Value
	}
	ctx := withVisitor(r.Context(), visitorID)

	responseJWT := r.URL.Query().Get("response")
	if responseJWT == "" {
		// Brightpay asks for a signed answer, so an unsigned one is never used.
		s.signInFailed(w, r, "unsigned_response")
		return
	}

	// Read the state to find the sign-in. VerifyJARM checks the signature before
	// the code is used.
	flow := s.takePending(extractJWTStringClaim(responseJWT, "state"), visitorID)
	if flow == nil {
		s.signInFailed(w, r, "unknown_sign_in")
		return
	}

	jarm, err := s.fapi.VerifyJARM(ctx, responseJWT, flow.State)
	if err != nil {
		s.traces.Record(ctx, FlowStep{
			Title:    "Rejected invalid JARM authorization response",
			State:    "failed",
			Request:  &FlowRequest{Method: http.MethodGet, URL: "/auth/callback"},
			Status:   http.StatusBadRequest,
			Error:    err.Error(),
			DocsHref: "https://docs.lumoauth.dev/oauth/fapi",
		})
		s.signInFailed(w, r, "invalid_response")
		return
	}
	if jarm.Error != "" {
		s.traces.Record(ctx, FlowStep{
			Title:    "LumoAuth answered with an error",
			State:    "failed",
			Request:  &FlowRequest{Method: http.MethodGet, URL: "/auth/callback"},
			Error:    jarm.Error + ": " + jarm.ErrorDescription,
			DocsHref: "https://docs.lumoauth.dev/oauth/authorize",
		})
		s.signInFailed(w, r, jarm.Error)
		return
	}

	tokens, err := s.fapi.ExchangeCode(ctx, flow.DPoP, jarm.Code, flow.CodeVerifier)
	if err != nil {
		s.signInFailed(w, r, "token_exchange_failed")
		return
	}

	sess := &UserSession{
		ID:        randomBase64URL(24),
		DPoP:      flow.DPoP,
		CreatedAt: time.Now(),
	}
	sess.useTokens(tokens)

	// The payment continues only for the customer who started it.
	if flow.PendingPayment != nil && flow.StepUpSubject == sess.Subject {
		sess.PendingPayment = flow.PendingPayment
	}

	previous := s.currentSession(r)
	s.mu.Lock()
	for id, old := range s.sessions {
		if time.Since(old.CreatedAt) > sessionLifetime {
			delete(s.sessions, id)
		}
	}
	if previous != nil {
		delete(s.sessions, previous.ID)
	}
	s.sessions[sess.ID] = sess
	s.mu.Unlock()
	if previous != nil {
		_ = s.fapi.Revoke(ctx, previous.RefreshToken, "refresh_token")
	}

	s.setCookie(w, sessionCookieName, sess.ID, sessionLifetime)
	http.Redirect(w, r, s.cfg.WebOrigin+"/", http.StatusFound)
}

func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	sess := s.currentSession(r)
	if sess == nil {
		writeJSON(w, http.StatusOK, map[string]any{"signedIn": false})
		return
	}
	balance, payments := s.accountView(sess.Subject)

	writeJSON(w, http.StatusOK, map[string]any{
		"signedIn":       true,
		"subject":        sess.Subject,
		"email":          sess.Email,
		"name":           sess.Name,
		"acr":            sess.ACR,
		"amr":            sess.AMR,
		"authTime":       sess.AuthTime,
		"scope":          sess.Scope,
		"dpopThumbprint": sess.DPoP.Thumbprint(),
		"expiresAt":      sess.ExpiresAt.UTC().Format(time.RFC3339),
		"pendingPayment": s.takePendingPayment(sess.ID),
		"balanceCents":   balance,
		"payments":       payments,
	})
}

// takePendingPayment returns the payment that waited for the step-up, once.
func (s *Server) takePendingPayment(sessionID string) *PaymentRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	sess := s.sessions[sessionID]
	if sess == nil || sess.PendingPayment == nil {
		return nil
	}
	updated := *sess
	updated.PendingPayment = nil
	s.sessions[sessionID] = &updated
	return sess.PendingPayment
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	endSessionURL := ""
	if sess := s.currentSession(r); sess != nil {
		if s.fapi != nil {
			_ = s.fapi.Revoke(r.Context(), sess.AccessToken, "access_token")
			_ = s.fapi.Revoke(r.Context(), sess.RefreshToken, "refresh_token")
			endSessionURL = s.fapi.EndSessionURL(sess.IDToken, s.cfg.WebOrigin+"/", "")
		}
		s.mu.Lock()
		delete(s.sessions, sess.ID)
		s.mu.Unlock()
	}
	s.setCookie(w, sessionCookieName, "", -time.Second)
	writeJSON(w, http.StatusOK, map[string]any{"signedOut": true, "endSessionUrl": endSessionURL})
}

// handleBffPay submits a bill payment to the protected Payments API resource
// server using the session's DPoP keypair (handling use_dpop_nonce retries).
func (s *Server) handleBffPay(w http.ResponseWriter, r *http.Request) {
	sess := s.freshSession(r)
	if sess == nil {
		writeJSON(w, http.StatusUnauthorized, notSignedIn)
		return
	}

	var payReq PaymentRequest
	if err := json.NewDecoder(r.Body).Decode(&payReq); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_request"})
		return
	}
	bodyBytes, _ := json.Marshal(payReq)
	targetURL := s.cfg.SelfBaseURL + "/api/payments"

	resp, respBody, err := s.callProtectedWithDPoP(r.Context(), sess, http.MethodPost, targetURL, bodyBytes)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "upstream_error", "error_description": err.Error()})
		return
	}
	if wwwAuth := resp.Header.Get("WWW-Authenticate"); wwwAuth != "" {
		w.Header().Set("WWW-Authenticate", wwwAuth)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(respBody)
}

// handleStolenToken hands the access token to its owner, for the curl command of
// the walkthrough. A real application keeps the token on the server: the only
// reason to show it here is to prove that the token is of no use without the key.
func (s *Server) handleStolenToken(w http.ResponseWriter, r *http.Request) {
	sess := s.freshSession(r)
	if sess == nil {
		writeJSON(w, http.StatusUnauthorized, notSignedIn)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"accessToken": sess.AccessToken})
}

// handleReplayTest executes three live attacks against the DPoP-protected
// Payments API so the reader can prove stolen tokens are useless:
//  1. Exact proof replay (same jti twice) -> 200, then 401
//  2. Plain Bearer authorization header -> 401
//  3. Proof signed with an attacker's key -> 401 (cnf.jkt mismatch)
func (s *Server) handleReplayTest(w http.ResponseWriter, r *http.Request) {
	sess := s.freshSession(r)
	if sess == nil {
		writeJSON(w, http.StatusUnauthorized, notSignedIn)
		return
	}

	targetURL := s.cfg.SelfBaseURL + "/api/payments/account"
	client := &http.Client{Timeout: 10 * time.Second}

	// Ensure the session signer holds the current server nonce.
	_, _, _ = s.callProtectedWithDPoP(r.Context(), sess, http.MethodGet, targetURL, nil)

	// Test 1: Replaying the exact same signed DPoP proof twice.
	capturedReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
	capturedReq.Header.Set(traceHeader, visitorFrom(r.Context()))
	_ = sess.DPoP.AuthorizeRequest(capturedReq, sess.AccessToken)
	capturedProof := capturedReq.Header.Get(lumoauth.DPoPHeader)

	firstResp, err := client.Do(capturedReq)
	firstStatus := 0
	if err == nil {
		firstStatus = firstResp.StatusCode
		_, _ = io.ReadAll(firstResp.Body)
		firstResp.Body.Close()
	}

	replayReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
	replayReq.Header.Set(traceHeader, visitorFrom(r.Context()))
	replayReq.Header.Set("Authorization", lumoauth.DPoPTokenType+" "+sess.AccessToken)
	replayReq.Header.Set(lumoauth.DPoPHeader, capturedProof)
	secondResp, err := client.Do(replayReq)
	secondStatus, secondErr := 0, ""
	if err == nil {
		secondStatus = secondResp.StatusCode
		secondErr = readErrorCode(secondResp.Body)
		secondResp.Body.Close()
	}

	// Test 2: Replaying the stolen token with Authorization: Bearer (no DPoP proof).
	bearerReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
	bearerReq.Header.Set(traceHeader, visitorFrom(r.Context()))
	bearerReq.Header.Set("Authorization", "Bearer "+sess.AccessToken)
	bearerResp, err := client.Do(bearerReq)
	bearerStatus, bearerErr := 0, ""
	if err == nil {
		bearerStatus = bearerResp.StatusCode
		bearerErr = readErrorCode(bearerResp.Body)
		bearerResp.Body.Close()
	}

	// Test 3: Signing a proof with a different keypair (cnf.jkt mismatch).
	attackerSigner, _ := lumoauth.NewDPoPSigner()
	attackerSigner.SetNonce(targetURL, sess.DPoP.Nonce(targetURL))
	rogueReq, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
	rogueReq.Header.Set(traceHeader, visitorFrom(r.Context()))
	_ = attackerSigner.AuthorizeRequest(rogueReq, sess.AccessToken)
	rogueResp, err := client.Do(rogueReq)
	rogueStatus, rogueErr := 0, ""
	if err == nil {
		rogueStatus = rogueResp.StatusCode
		rogueErr = readErrorCode(rogueResp.Body)
		rogueResp.Body.Close()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"results": []map[string]any{
			{
				"test":         "proof_replay",
				"label":        "Replaying the exact same DPoP proof (jti)",
				"firstStatus":  firstStatus,
				"secondStatus": secondStatus,
				"error":        secondErr,
				"blocked":      secondStatus == http.StatusUnauthorized,
			},
			{
				"test":    "plain_bearer",
				"label":   "Using the stolen token with Authorization: Bearer",
				"status":  bearerStatus,
				"error":   bearerErr,
				"blocked": bearerStatus == http.StatusUnauthorized,
			},
			{
				"test":    "wrong_key",
				"label":   "Presenting a DPoP proof signed by another key",
				"status":  rogueStatus,
				"error":   rogueErr,
				"blocked": rogueStatus == http.StatusUnauthorized,
			},
		},
	})
}

func (s *Server) handleIntrospect(w http.ResponseWriter, r *http.Request) {
	sess := s.freshSession(r)
	if sess == nil || s.fapi == nil {
		writeJSON(w, http.StatusUnauthorized, notSignedIn)
		return
	}
	res, status, err := s.fapi.Introspect(r.Context(), sess.AccessToken)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, status, res)
}

// ── Protected Payments API resource handlers ──────────────────────────────

func (s *Server) handleAccount(w http.ResponseWriter, r *http.Request) {
	claims, _ := lumoauth.AccessTokenFromContext(r.Context())
	jkt := ""
	if claims.Confirmation != nil {
		jkt = claims.Confirmation.JKT
	}
	balance, _ := s.accountView(claims.Subject)

	s.traces.Record(r.Context(), FlowStep{
		Title:    "Verified DPoP-bound token on GET /api/payments/account",
		State:    "done",
		Request:  &FlowRequest{Method: r.Method, URL: r.URL.Path},
		Status:   http.StatusOK,
		Note:     fmt.Sprintf("Verified token signature, audience, DPoP nonce, jti uniqueness, and cnf.jkt (%s).", jkt),
		DocsHref: "https://docs.lumoauth.dev/oauth/security",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"subject":      claims.Subject,
		"balanceCents": balance,
		"currency":     "USD",
		"dpopJkt":      jkt,
		"scope":        claims.Scope,
	})
}

func (s *Server) handleListPayments(w http.ResponseWriter, r *http.Request) {
	claims, _ := lumoauth.AccessTokenFromContext(r.Context())
	balance, items := s.accountView(claims.Subject)
	writeJSON(w, http.StatusOK, map[string]any{
		"balanceCents": balance,
		"payments":     items,
	})
}

func (s *Server) handleCreatePayment(w http.ResponseWriter, r *http.Request) {
	claims, _ := lumoauth.AccessTokenFromContext(r.Context())
	var req PaymentRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_request", "error_description": "Invalid JSON body."})
		return
	}
	req.Payee = strings.TrimSpace(req.Payee)
	req.Reference = strings.TrimSpace(req.Reference)
	if req.Payee == "" || req.AmountCents <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_request", "error_description": "Payee and positive amountCents are required."})
		return
	}

	// Enforce RFC 9470 step-up authentication for payments over the threshold ($500).
	if !checkStepUp(w, r, claims, req.AmountCents, s.cfg.StepUpThresholdCents, s.cfg.StepUpMaxAgeSeconds, s.traces) {
		return
	}

	jkt := ""
	if claims.Confirmation != nil {
		jkt = claims.Confirmation.JKT
	}
	acr, _ := claims.Raw["acr"].(string)
	amr := stringSliceClaim(claims.Raw["amr"])

	record, balance := s.settle(PaymentRecord{
		Payee:       req.Payee,
		Reference:   req.Reference,
		AmountCents: req.AmountCents,
		Channel:     "web-fapi2",
		Subject:     claims.Subject,
		ACR:         acr,
		AMR:         amr,
		DPoPJKT:     jkt,
	})

	s.traces.Record(r.Context(), FlowStep{
		Title:    fmt.Sprintf("Settled bill payment %s ($%.2f to %s)", record.ID, float64(req.AmountCents)/100, req.Payee),
		State:    "done",
		Request:  &FlowRequest{Method: r.Method, URL: r.URL.Path},
		Status:   http.StatusCreated,
		Note:     fmt.Sprintf("Verified the DPoP proof (cnf.jkt=%s) and the scope payments:write.", jkt),
		Details:  map[string]any{"paymentId": record.ID, "amountCents": req.AmountCents, "acr": acr, "amr": amr},
		DocsHref: "https://docs.lumoauth.dev/oauth/fapi",
	})

	writeJSON(w, http.StatusCreated, map[string]any{
		"payment":      record,
		"balanceCents": balance,
	})
}

// handleCIBASettle books a call-centre payment after the customer approved the
// OpenID CIBA request. The middleware has verified the token, its DPoP proof, its
// application and its scope. The customer is the `sub` of the token, never a value
// of the request body, and each token settles one payment.
func (s *Server) handleCIBASettle(w http.ResponseWriter, r *http.Request) {
	claims, _ := lumoauth.AccessTokenFromContext(r.Context())
	var body PaymentRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Payee == "" || body.AmountCents <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_request"})
		return
	}
	if !s.spend(claims) {
		writeJSON(w, http.StatusConflict, map[string]string{
			"error":             "approval_already_used",
			"error_description": "This approval has already settled a payment.",
		})
		return
	}

	record, balance := s.settle(PaymentRecord{
		Payee:       body.Payee,
		Reference:   body.Reference,
		AmountCents: body.AmountCents,
		Channel:     "call-centre-ciba",
		Subject:     claims.Subject,
		DPoPJKT:     claims.Confirmation.JKT,
	})
	writeJSON(w, http.StatusCreated, map[string]any{"payment": record, "balanceCents": balance})
}

// spend marks a CIBA token as used and reports false when it was used before.
func (s *Server) spend(claims *lumoauth.AccessTokenClaims) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	for jti, expires := range s.settled {
		if expires+60 < now {
			delete(s.settled, jti)
		}
	}
	if _, used := s.settled[claims.JTI]; used || claims.JTI == "" {
		return false
	}
	s.settled[claims.JTI] = claims.Expires
	return true
}

// handleAuditEvents shows a customer their own events. The Admin API key can read
// the events of everybody, so the filter comes from the session.
func (s *Server) handleAuditEvents(w http.ResponseWriter, r *http.Request) {
	sess := s.currentSession(r)
	if sess == nil {
		writeJSON(w, http.StatusUnauthorized, notSignedIn)
		return
	}
	if s.cfg.APIKey == "" || s.issuer == "" {
		writeJSON(w, http.StatusOK, map[string]any{
			"available": false,
			"events":    []any{},
			"note":      "Set LUMOAUTH_API_KEY (with admin:audit-logs:read) to show your events in the audit log.",
		})
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, s.issuer+"/admin/audit-logs?limit=10&actorId="+url.QueryEscape(sess.Subject), nil)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	req.Header.Set("X-API-Key", s.cfg.APIKey)
	req.Header.Set("Accept", "application/json")
	resp, err := (&http.Client{Timeout: 8 * time.Second}).Do(req)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		writeJSON(w, http.StatusOK, map[string]any{
			"available": false,
			"events":    []any{},
			"note":      fmt.Sprintf("Admin audit logs answered HTTP %d.", resp.StatusCode),
		})
		return
	}
	var parsed map[string]any
	_ = json.Unmarshal(raw, &parsed)
	writeJSON(w, http.StatusOK, map[string]any{
		"available": true,
		"events":    parsed["data"],
	})
}

// callProtectedWithDPoP sends a DPoP-authorized request to the Payments API and
// retries once automatically when the server returns 401 use_dpop_nonce.
func (s *Server) callProtectedWithDPoP(
	ctx context.Context,
	sess *UserSession,
	method, targetURL string,
	body []byte,
) (*http.Response, []byte, error) {
	client := &http.Client{Timeout: 10 * time.Second}
	for attempt := 0; attempt < 2; attempt++ {
		var bodyReader io.Reader
		if body != nil {
			bodyReader = bytes.NewReader(body)
		}
		req, err := http.NewRequestWithContext(ctx, method, targetURL, bodyReader)
		if err != nil {
			return nil, nil, err
		}
		req.Header.Set(traceHeader, visitorFrom(ctx))
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if err := sess.DPoP.AuthorizeRequest(req, sess.AccessToken); err != nil {
			return nil, nil, err
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, nil, err
		}
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if attempt == 0 && resp.StatusCode == http.StatusUnauthorized && sess.DPoP.RememberNonce(resp) {
			continue
		}
		return resp, raw, nil
	}
	return nil, nil, fmt.Errorf("DPoP nonce retry failed")
}

var notSignedIn = map[string]string{
	"error":             "not_signed_in",
	"error_description": "Sign in first.",
}

func (s *Server) currentSession(r *http.Request) *UserSession {
	cookie, err := r.Cookie(sessionCookieName)
	if err != nil || cookie.Value == "" {
		return nil
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	sess := s.sessions[cookie.Value]
	if sess == nil || time.Since(sess.CreatedAt) > sessionLifetime {
		return nil
	}
	return sess
}

// freshSession returns the session with an access token that is valid for at
// least 30 seconds more. It uses the refresh token when the old one runs out, and
// ends the session when LumoAuth refuses the refresh.
func (s *Server) freshSession(r *http.Request) *UserSession {
	sess := s.currentSession(r)
	if sess == nil || s.fapi == nil || time.Until(sess.ExpiresAt) > 30*time.Second {
		return sess
	}
	// One refresh at a time: LumoAuth replaces the refresh token at each use.
	s.refreshMu.Lock()
	defer s.refreshMu.Unlock()
	if sess = s.currentSession(r); sess == nil || time.Until(sess.ExpiresAt) > 30*time.Second {
		return sess
	}
	tokens, err := s.fapi.Refresh(r.Context(), sess.DPoP, sess.RefreshToken)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err != nil {
		delete(s.sessions, sess.ID)
		return nil
	}
	updated := *sess
	updated.useTokens(tokens)
	s.sessions[sess.ID] = &updated
	return &updated
}

// useTokens stores a token answer and reads the claims that the page shows. A
// refresh answer can leave out the refresh token and the ID token: keep the old ones.
func (sess *UserSession) useTokens(tokens *TokenBundle) {
	sess.AccessToken = tokens.AccessToken
	sess.ExpiresAt = time.Now().Add(time.Duration(tokens.ExpiresIn) * time.Second)
	if tokens.RefreshToken != "" {
		sess.RefreshToken = tokens.RefreshToken
	}
	if tokens.IDToken != "" {
		sess.IDToken = tokens.IDToken
	}
	if tokens.Scope != "" {
		sess.Scope = tokens.Scope
	}
	_, claims, err := decodeJWTParts(sess.AccessToken)
	if err != nil {
		return
	}
	sess.Subject = stringClaim(claims["sub"])
	sess.Email = stringClaim(claims["email"])
	sess.Name = stringClaim(claims["name"])
	sess.ACR = stringClaim(claims["acr"])
	sess.AMR = stringSliceClaim(claims["amr"])
	sess.AuthTime = claimInt64(claims["auth_time"])
}

func stringSliceClaim(raw any) []string {
	items, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(items))
	for _, item := range items {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func readErrorCode(r io.Reader) string {
	var body struct {
		Error string `json:"error"`
	}
	_ = json.NewDecoder(r).Decode(&body)
	return body.Error
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func envOr(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}

func main() {
	cfg := loadConfig()
	srv := newServer(cfg)
	addr := ":" + cfg.Port
	log.Printf("Brightpay Payments API listening on http://localhost%s (resource=%s, configured=%v)", addr, cfg.ResourceURI, len(srv.missing) == 0)
	server := &http.Server{Addr: addr, Handler: srv.routes(), ReadHeaderTimeout: 10 * time.Second}
	if err := server.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}
