package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// CIBARequest tracks one call-centre phone payment from initiation through approval or denial.
type CIBARequest struct {
	ID             string         `json:"id"`
	AuthReqIDShort string         `json:"authReqIdShort"`
	CustomerEmail  string         `json:"customerEmail"`
	Payee          string         `json:"payee"`
	Reference      string         `json:"reference"`
	AmountCents    int64          `json:"amountCents"`
	AmountDisplay  string         `json:"amountDisplay"`
	BindingMessage string         `json:"bindingMessage"`
	Status         string         `json:"status"` // "pending" | "approved" | "denied" | "expired" | "failed"
	StatusNote     string         `json:"statusNote"`
	PollCount      int            `json:"pollCount"`
	IntervalSec    int            `json:"intervalSec"`
	PaymentID      string         `json:"paymentId,omitempty"`
	TokenClaims    map[string]any `json:"tokenClaims,omitempty"`
	CreatedAt      string         `json:"createdAt"`
}

// TraceStep has the same shape as the steps of the Brightpay "How this works" panel, for CIBA flows.
type TraceStep struct {
	ID        string         `json:"id"`
	Timestamp string         `json:"timestamp"`
	Title     string         `json:"title"`
	State     string         `json:"state"`
	Method    string         `json:"method,omitempty"`
	URL       string         `json:"url,omitempty"`
	Status    int            `json:"status,omitempty"`
	Note      string         `json:"note,omitempty"`
	Error     string         `json:"error,omitempty"`
	Claims    map[string]any `json:"claims,omitempty"`
	DocsHref  string         `json:"docsHref,omitempty"`
}

// CIBAManager initiates OpenID CIBA backchannel authentication requests and
// polls LumoAuth's token endpoint until the customer approves or denies.
type CIBAManager struct {
	issuer         string
	clientID       string
	clientSecret   string
	paymentsAPIURL string
	resource       string
	dpop           *lumoauth.DPoPSigner
	httpClient     *http.Client

	mu       sync.RWMutex
	requests []*CIBARequest
	steps    []TraceStep
	reqSeq   atomic.Int64
	stepSeq  atomic.Int64
}

func NewCIBAManager(issuer, clientID, clientSecret, paymentsAPIURL, resource string) (*CIBAManager, error) {
	// The tokens of approved payments are bound to this key. It stays in memory.
	dpop, err := lumoauth.NewDPoPSigner()
	if err != nil {
		return nil, fmt.Errorf("create DPoP key: %w", err)
	}
	return &CIBAManager{
		issuer:         strings.TrimRight(issuer, "/"),
		clientID:       clientID,
		clientSecret:   clientSecret,
		paymentsAPIURL: strings.TrimRight(paymentsAPIURL, "/"),
		resource:       resource,
		dpop:           dpop,
		httpClient:     &http.Client{Timeout: 15 * time.Second},
	}, nil
}

func (m *CIBAManager) recordStep(step TraceStep) {
	step.ID = fmt.Sprintf("ciba-step-%d", m.stepSeq.Add(1))
	step.Timestamp = time.Now().UTC().Format(time.RFC3339)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.steps = append(m.steps, step)
	if len(m.steps) > 60 {
		m.steps = m.steps[len(m.steps)-60:]
	}
}

func (m *CIBAManager) Snapshot() ([]CIBARequest, []TraceStep) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	reqs := make([]CIBARequest, len(m.requests))
	for i, r := range m.requests {
		reqs[i] = *r
	}
	steps := make([]TraceStep, len(m.steps))
	copy(steps, m.steps)
	return reqs, steps
}

// Start posts to POST /oauth/bc-authorize and spawns a background goroutine
// that polls POST /oauth/token (urn:openid:params:grant-type:ciba).
func (m *CIBAManager) Start(ctx context.Context, customerEmail, payee, reference string, amountCents int64) (*CIBARequest, error) {
	bcURL := m.issuer + "/oauth/bc-authorize"
	// The server writes the message from the payment itself. A representative cannot
	// type a message that shows another amount than the one that is settled.
	bindingMessage := fmt.Sprintf("Pay %s $%.2f - Ref %s", payee, float64(amountCents)/100, reference)
	if len(bindingMessage) > 255 {
		return nil, fmt.Errorf("the payee and the reference are too long for the customer's message")
	}

	form := url.Values{
		"scope":           {"openid profile email payments:write"},
		"login_hint":      {customerEmail},
		"binding_message": {bindingMessage},
		// The customer must confirm with a second factor before LumoAuth
		// records the approval.
		"acr_values": {"urn:lumoauth:acr:mfa"},
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, bcURL, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth(m.clientID, m.clientSecret)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := m.httpClient.Do(req)
	if err != nil {
		m.recordStep(TraceStep{
			Title:    "Failed to reach CIBA backchannel endpoint",
			State:    "failed",
			Method:   http.MethodPost,
			URL:      bcURL,
			Error:    err.Error(),
			DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
		})
		return nil, err
	}
	rawBody, _ := io.ReadAll(resp.Body)
	resp.Body.Close()

	var bcResp struct {
		AuthReqID        string `json:"auth_req_id"`
		ExpiresIn        int    `json:"expires_in"`
		Interval         int    `json:"interval"`
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	_ = json.Unmarshal(rawBody, &bcResp)

	if resp.StatusCode < 200 || resp.StatusCode >= 300 || bcResp.AuthReqID == "" {
		msg := bcResp.Error
		if bcResp.ErrorDescription != "" {
			msg = fmt.Sprintf("%s: %s", bcResp.Error, bcResp.ErrorDescription)
		}
		if msg == "" {
			msg = strings.TrimSpace(string(rawBody))
		}
		m.recordStep(TraceStep{
			Title:    "Backchannel authorization request rejected",
			State:    "failed",
			Method:   http.MethodPost,
			URL:      bcURL,
			Status:   resp.StatusCode,
			Error:    msg,
			DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
		})
		return nil, fmt.Errorf("bc-authorize answered HTTP %d (%s)", resp.StatusCode, msg)
	}

	interval := bcResp.Interval
	if interval <= 0 {
		interval = 5
	}
	expiresIn := bcResp.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 120
	}

	shortID := bcResp.AuthReqID
	if len(shortID) > 10 {
		shortID = shortID[:10] + "..."
	}

	item := &CIBARequest{
		ID:             fmt.Sprintf("call-%d", m.reqSeq.Add(1)),
		AuthReqIDShort: shortID,
		CustomerEmail:  customerEmail,
		Payee:          payee,
		Reference:      reference,
		AmountCents:    amountCents,
		AmountDisplay:  fmt.Sprintf("$%.2f", float64(amountCents)/100),
		BindingMessage: bindingMessage,
		Status:         "pending",
		StatusNote:     "Read the message aloud and wait for the customer's answer.",
		IntervalSec:    interval,
		CreatedAt:      time.Now().UTC().Format(time.RFC3339),
	}

	m.mu.Lock()
	m.requests = append([]*CIBARequest{item}, m.requests...)
	m.mu.Unlock()

	m.recordStep(TraceStep{
		Title:    fmt.Sprintf("Started CIBA request %s for %s", item.ID, customerEmail),
		State:    "done",
		Method:   http.MethodPost,
		URL:      bcURL,
		Status:   resp.StatusCode,
		Note:     fmt.Sprintf("LumoAuth returned auth_req_id=%s (expires in %ds, poll interval %ds). The customer sees the message %q.", shortID, expiresIn, interval, bindingMessage),
		DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
	})

	go m.pollLoop(item, bcResp.AuthReqID, time.Duration(interval)*time.Second, time.Now().Add(time.Duration(expiresIn)*time.Second))
	return item, nil
}

func (m *CIBAManager) pollLoop(item *CIBARequest, authReqID string, interval time.Duration, deadline time.Time) {
	tokenURL := m.issuer + "/oauth/token"
	useNonceNow := false
	for {
		if time.Now().After(deadline) {
			m.updateStatus(item, "expired", "The customer did not answer before expires_in elapsed.")
			m.recordStep(TraceStep{
				Title:    fmt.Sprintf("CIBA request %s timed out", item.ID),
				State:    "failed",
				Method:   http.MethodPost,
				URL:      tokenURL,
				Error:    "expired_token",
				DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
			})
			return
		}

		if !useNonceNow {
			time.Sleep(interval)
		}

		form := url.Values{
			"grant_type":  {"urn:openid:params:grant-type:ciba"},
			"auth_req_id": {authReqID},
			"resource":    {m.resource},
		}
		req, err := http.NewRequest(http.MethodPost, tokenURL, strings.NewReader(form.Encode()))
		if err != nil {
			m.updateStatus(item, "failed", err.Error())
			return
		}
		proof, err := m.dpop.Proof(http.MethodPost, tokenURL)
		if err != nil {
			m.updateStatus(item, "failed", err.Error())
			return
		}
		req.Header.Set(lumoauth.DPoPHeader, proof)
		req.SetBasicAuth(m.clientID, m.clientSecret)
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")

		resp, err := m.httpClient.Do(req)
		if err != nil {
			useNonceNow = false
			m.updateStatus(item, "pending", "Transient network error while polling; retrying.")
			continue
		}
		rawBody, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		newNonce := m.dpop.RememberNonce(resp)

		m.mu.Lock()
		item.PollCount++
		pollNum := item.PollCount
		m.mu.Unlock()

		var tokenResp struct {
			AccessToken      string `json:"access_token"`
			IDToken          string `json:"id_token"`
			TokenType        string `json:"token_type"`
			Scope            string `json:"scope"`
			ExpiresIn        int    `json:"expires_in"`
			Error            string `json:"error"`
			ErrorDescription string `json:"error_description"`
		}
		_ = json.Unmarshal(rawBody, &tokenResp)

		retried := useNonceNow
		useNonceNow = false
		switch tokenResp.Error {
		case "use_dpop_nonce":
			if retried || !newNonce {
				m.updateStatus(item, "failed", "LumoAuth refused the DPoP nonce twice.")
				return
			}
			useNonceNow = true
			continue
		case "authorization_pending":
			m.updateStatus(item, "pending", fmt.Sprintf("Poll #%d: authorization_pending, waiting for the customer's answer.", pollNum))
			continue
		case "slow_down":
			interval += 5 * time.Second
			m.mu.Lock()
			item.IntervalSec = int(interval / time.Second)
			m.mu.Unlock()
			m.updateStatus(item, "pending", fmt.Sprintf("Server answered slow_down; increased polling interval to %ds.", int(interval/time.Second)))
			continue
		case "access_denied":
			m.updateStatus(item, "denied", deniedNote(tokenResp.ErrorDescription))
			m.recordStep(TraceStep{
				Title:    fmt.Sprintf("CIBA request %s was denied", item.ID),
				State:    "failed",
				Method:   http.MethodPost,
				URL:      tokenURL,
				Status:   resp.StatusCode,
				Error:    "access_denied: " + tokenResp.ErrorDescription,
				DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
			})
			return
		case "expired_token":
			m.updateStatus(item, "expired", "LumoAuth reported expired_token before approval arrived.")
			m.recordStep(TraceStep{
				Title:    fmt.Sprintf("CIBA request %s expired", item.ID),
				State:    "failed",
				Method:   http.MethodPost,
				URL:      tokenURL,
				Status:   resp.StatusCode,
				Error:    "expired_token",
				DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
			})
			return
		case "":
			if resp.StatusCode >= 200 && resp.StatusCode < 300 && tokenResp.AccessToken != "" {
				safeClaims := decodeSafeClaims(tokenResp.AccessToken, tokenResp.IDToken)
				m.recordStep(TraceStep{
					Title:    fmt.Sprintf("Customer approved CIBA request %s", item.ID),
					State:    "done",
					Method:   http.MethodPost,
					URL:      tokenURL,
					Status:   resp.StatusCode,
					Note:     fmt.Sprintf("Received a %s token after %d poll(s) with scope %q.", tokenResp.TokenType, pollNum, tokenResp.Scope),
					Claims:   safeClaims,
					DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
				})

				paymentID, settleErr := m.settlePayment(item, tokenResp.AccessToken)
				settleStep := TraceStep{
					Title:    fmt.Sprintf("Settled the payment of %s as %s", item.ID, paymentID),
					State:    "done",
					Method:   http.MethodPost,
					URL:      m.paymentsAPIURL + "/api/payments/ciba-settle",
					Status:   http.StatusCreated,
					Note:     "The Payments API verified the token, its DPoP proof, the application and the scope.",
					DocsHref: "https://docs.lumoauth.dev/oauth/security",
				}
				status, note := "approved", fmt.Sprintf("The customer approved. Payment settled as %s.", paymentID)
				if settleErr != nil {
					settleStep.Title = fmt.Sprintf("The Payments API did not settle %s", item.ID)
					settleStep.State, settleStep.Status, settleStep.Note = "failed", 0, ""
					settleStep.Error = settleErr.Error()
					status, note = "failed", "The customer approved, but the payment was not settled: "+settleErr.Error()
				}
				m.recordStep(settleStep)
				m.mu.Lock()
				item.Status, item.StatusNote = status, note
				item.TokenClaims, item.PaymentID = safeClaims, paymentID
				m.mu.Unlock()
				return
			}
			m.updateStatus(item, "failed", fmt.Sprintf("Unexpected HTTP %d from token endpoint.", resp.StatusCode))
			return
		default:
			msg := fmt.Sprintf("%s: %s", tokenResp.Error, tokenResp.ErrorDescription)
			m.updateStatus(item, "failed", msg)
			m.recordStep(TraceStep{
				Title:    fmt.Sprintf("CIBA poll failed for %s", item.ID),
				State:    "failed",
				Method:   http.MethodPost,
				URL:      tokenURL,
				Status:   resp.StatusCode,
				Error:    msg,
				DocsHref: "https://docs.lumoauth.dev/oauth/ciba",
			})
			return
		}
	}
}

// settlePayment calls the Payments API with the DPoP-bound token of the approval.
// The API sends a nonce with its first 401, so the call is repeated once.
func (m *CIBAManager) settlePayment(item *CIBARequest, accessToken string) (string, error) {
	payload, err := json.Marshal(map[string]any{
		"payee":       item.Payee,
		"reference":   item.Reference,
		"amountCents": item.AmountCents,
	})
	if err != nil {
		return "", err
	}
	settleURL := m.paymentsAPIURL + "/api/payments/ciba-settle"
	for attempt := 0; attempt < 2; attempt++ {
		req, err := http.NewRequest(http.MethodPost, settleURL, bytes.NewReader(payload))
		if err != nil {
			return "", err
		}
		req.Header.Set("Content-Type", "application/json")
		if err := m.dpop.AuthorizeRequest(req, accessToken); err != nil {
			return "", err
		}
		resp, err := m.httpClient.Do(req)
		if err != nil {
			return "", err
		}
		var body struct {
			Payment struct {
				ID string `json:"id"`
			} `json:"payment"`
			Error            string `json:"error"`
			ErrorDescription string `json:"error_description"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		if resp.StatusCode == http.StatusCreated {
			return body.Payment.ID, nil
		}
		if attempt == 0 && body.Error == "use_dpop_nonce" && m.dpop.RememberNonce(resp) {
			continue
		}
		return "", fmt.Errorf("HTTP %d (%s: %s)", resp.StatusCode, body.Error, body.ErrorDescription)
	}
	return "", fmt.Errorf("the Payments API refused the DPoP nonce")
}

// deniedNote explains an access_denied answer. LumoAuth also denies a request of a
// customer who has no second factor.
func deniedNote(description string) string {
	if strings.Contains(description, "factor") {
		return "LumoAuth refused: " + description
	}
	return "The customer denied the payment."
}

func (m *CIBAManager) updateStatus(item *CIBARequest, status, note string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	item.Status = status
	item.StatusNote = note
}

// decodeSafeClaims extracts non-secret diagnostic JWT claims for display in the console.
func decodeSafeClaims(accessToken, idToken string) map[string]any {
	out := map[string]any{}
	for _, candidate := range []string{accessToken, idToken} {
		parts := strings.Split(candidate, ".")
		if len(parts) != 3 {
			continue
		}
		raw, err := base64.RawURLEncoding.DecodeString(parts[1])
		if err != nil {
			continue
		}
		var claims map[string]any
		if json.Unmarshal(raw, &claims) != nil {
			continue
		}
		for _, field := range []string{"iss", "sub", "aud", "client_id", "email", "name", "scope", "cnf", "exp"} {
			if val, exists := claims[field]; exists {
				if _, already := out[field]; !already {
					out[field] = val
				}
			}
		}
	}
	return out
}
