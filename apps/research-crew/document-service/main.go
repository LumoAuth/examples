// Northwind Labs Document Service.
//
// Verifies delegated LumoAuth access tokens with the Go SDK, extracts and
// validates the nested RFC 8693 `act` actor chain (Analyst -> Coordinator ->
// Specialist), exchanges the delegated token for a short-lived RFC Transaction
// Token across three internal service hops, and exposes `/api/chain-events` for
// the React Chain Viewer.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

type documentRecord struct {
	ID             string `json:"id"`
	Title          string `json:"title"`
	Region         string `json:"region"`
	Classification string `json:"classification"`
	UpdatedAt      string `json:"updatedAt"`
	Excerpt        string `json:"excerpt"`
}

var northwindDocuments = []documentRecord{
	{
		ID:             "DOC-2026-041",
		Title:          "Q4 Nordic Battery Cell Supply Brief",
		Region:         "Nordics",
		Classification: "internal-research",
		UpdatedAt:      "2026-11-18",
		Excerpt:        "Cell capacity across Sweden and Norway grew 28% year over year while cathode refining lead times stabilized at 9 weeks.",
	},
	{
		ID:             "DOC-2026-044",
		Title:          "Acme Grid Storage Procurement Notes",
		Region:         "Northern Europe",
		Classification: "internal-research",
		UpdatedAt:      "2026-11-22",
		Excerpt:        "Acme Utilities expanded multi-year LFP storage bids by 420 MWh, favoring regional suppliers with verified trace audits.",
	},
	{
		ID:             "DOC-2026-049",
		Title:          "Contoso Logistics Port Throughput Memo",
		Region:         "Baltic Corridor",
		Classification: "internal-research",
		UpdatedAt:      "2026-11-25",
		Excerpt:        "Gothenburg and Helsinki freight slots cleared 14% faster after automated customs pre-clearance rolled out in October.",
	},
}

type warehouseMetric struct {
	Quarter     string  `json:"quarter"`
	Region      string  `json:"region"`
	ShipmentsMW float64 `json:"shipmentsMw"`
	RevenueMUSD float64 `json:"revenueMusd"`
	YoYGrowth   float64 `json:"yoyGrowthPct"`
}

var northwindWarehouseMetrics = []warehouseMetric{
	{Quarter: "2026-Q3", Region: "Nordics", ShipmentsMW: 612.4, RevenueMUSD: 94.8, YoYGrowth: 24.1},
	{Quarter: "2026-Q4", Region: "Nordics", ShipmentsMW: 748.0, RevenueMUSD: 118.6, YoYGrowth: 28.4},
	{Quarter: "2026-Q4", Region: "Baltic Corridor", ShipmentsMW: 304.5, RevenueMUSD: 47.2, YoYGrowth: 19.3},
}

func main() {
	baseURL := envOr("LUMOAUTH_URL", "https://app.lumoauth.dev")
	orgID := strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID"))
	audience := envOr("DOCUMENT_SERVICE_AUDIENCE", "https://documents.northwind.example.com")
	docClientID := strings.TrimSpace(os.Getenv("DOCUMENT_SERVICE_CLIENT_ID"))
	docClientSecret := strings.TrimSpace(os.Getenv("DOCUMENT_SERVICE_CLIENT_SECRET"))

	issuer := ""
	if orgID != "" {
		issuer = lumoauth.IssuerFor(baseURL, orgID)
	}

	directory := buildAgentDirectory()
	store := NewEventStore(directory)

	var txnManager *TransactionTokenManager
	var requireToken func(http.Handler) http.Handler
	if issuer != "" {
		keyCache := lumoauth.NewAccessTokenKeyCache(issuer, time.Hour, nil)
		txnManager = &TransactionTokenManager{
			Issuer:       issuer,
			ClientID:     docClientID,
			ClientSecret: docClientSecret,
			KeyCache:     keyCache,
			HTTPClient:   &http.Client{Timeout: 10 * time.Second},
		}
		requireToken = lumoauth.RequireAccessToken(lumoauth.AccessTokenVerifyOptions{
			Issuer:   issuer,
			Resource: audience,
			KeyCache: keyCache,
		})
	} else {
		requireToken = func(_ http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{
					"error":             "service_not_configured",
					"error_description": "Set LUMOAUTH_ORG_ID in .env and restart document-service.",
				})
			})
		}
	}

	mux := http.NewServeMux()

	// Health and configuration readiness check used by ConfigCheck and e2e tests.
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		missing := []string{}
		if orgID == "" {
			missing = append(missing, "LUMOAUTH_ORG_ID")
		}
		if docClientID == "" {
			missing = append(missing, "DOCUMENT_SERVICE_CLIENT_ID")
		}
		if docClientSecret == "" {
			missing = append(missing, "DOCUMENT_SERVICE_CLIENT_SECRET")
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"status":           "ok",
			"service":          "northwind-document-service",
			"issuer":           issuer,
			"audience":         audience,
			"txnTokensReady":   txnManager != nil && txnManager.Configured(),
			"missingEnv":       missing,
			"registeredAgents": len(directory),
		})
	})

	// GET /api/documents — requires delegated token with scope `documents:read`.
	mux.Handle("GET /api/documents", requireToken(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handleProtectedRead(w, r, "documents:read", "document_read", "search-internal-documents",
			[]string{"document-gateway", "policy-index", "blob-storage"},
			directory, txnManager, store, func(r *http.Request) any {
				query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
				matched := make([]documentRecord, 0, len(northwindDocuments))
				for _, doc := range northwindDocuments {
					if query == "" ||
						strings.Contains(strings.ToLower(doc.Title), query) ||
						strings.Contains(strings.ToLower(doc.Excerpt), query) ||
						strings.Contains(strings.ToLower(doc.Region), query) {
						matched = append(matched, doc)
					}
				}
				if len(matched) == 0 {
					matched = northwindDocuments
				}
				return map[string]any{"documents": matched}
			})
	})))

	// GET /api/warehouse — requires delegated token with scope `warehouse:query`.
	mux.Handle("GET /api/warehouse", requireToken(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handleProtectedRead(w, r, "warehouse:query", "warehouse_query", "query-warehouse-metrics",
			[]string{"document-gateway", "query-planner", "warehouse-store"},
			directory, txnManager, store, func(_ *http.Request) any {
				return map[string]any{"metrics": northwindWarehouseMetrics}
			})
	})))

	// POST /api/reports — requires delegated token with scope `reports:write`.
	mux.Handle("POST /api/reports", requireToken(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, _ := lumoauth.AccessTokenFromContext(r.Context())
		rawToken := bearerToken(r)
		traceparent := r.Header.Get("traceparent")
		traceID := ParseTraceID(traceparent)

		actors, rawChain, chainErr := ExtractDelegationChain(claims, directory)
		if chainErr != nil {
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error":             "invalid_delegation_chain",
				"error_description": chainErr.Error(),
			})
			return
		}

		header, payload := DecodeTokenParts(rawToken)
		tokenSummary := &TokenSummary{
			Title:    "Delegated access token (reports:write)",
			Verified: true,
			Header:   header,
			Payload:  payload,
		}

		if !claims.HasScope("reports:write") {
			event := ChainEvent{
				Kind:              "capability_denial",
				Method:            r.Method,
				Path:              r.URL.Path,
				Status:            http.StatusForbidden,
				Allowed:           false,
				Reason:            "insufficient_scope: token does not hold reports:write",
				TraceID:           traceID,
				Traceparent:       traceparent,
				Subject:           claims.Subject,
				SubjectLabel:      "Analyst (" + claims.Subject + ")",
				Actors:            actors,
				RawActorChain:     rawChain,
				Scopes:            claims.Scopes(),
				RequiredScope:     "reports:write",
				AccessTokenClaims: tokenSummary,
			}
			store.AddEvent(event)
			logChain(event)
			writeJSON(w, http.StatusForbidden, map[string]any{
				"error":             "insufficient_scope",
				"error_description": event.Reason,
				"chain":             actors,
			})
			return
		}

		var body struct {
			Topic    string   `json:"topic"`
			Title    string   `json:"title"`
			Summary  string   `json:"summary"`
			Findings []string `json:"findings"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_json"})
			return
		}

		hops, txnSummary, _ := txnManager.RunInternalHops(
			r.Context(),
			rawToken,
			"publish-market-report",
			"reports:write",
			traceparent,
			[]string{"document-gateway", "report-validator", "report-archive"},
		)

		report := MarketReport{
			ID:         fmt.Sprintf("RPT-%d", time.Now().Unix()),
			Topic:      body.Topic,
			Title:      body.Title,
			Summary:    body.Summary,
			Findings:   body.Findings,
			CreatedAt:  time.Now().UTC().Format(time.RFC3339),
			TraceID:    traceID,
			Subject:    claims.Subject,
			ActorChain: actors,
		}
		store.AddReport(report)

		event := ChainEvent{
			Kind:              "report_write",
			Method:            r.Method,
			Path:              r.URL.Path,
			Status:            http.StatusCreated,
			Allowed:           true,
			TraceID:           traceID,
			Traceparent:       traceparent,
			Subject:           claims.Subject,
			SubjectLabel:      "Analyst (" + claims.Subject + ")",
			Actors:            actors,
			RawActorChain:     rawChain,
			Scopes:            claims.Scopes(),
			RequiredScope:     "reports:write",
			TransactionHops:   hops,
			AccessTokenClaims: tokenSummary,
			TxnTokenClaims:    txnSummary,
		}
		store.AddEvent(event)
		logChain(event)

		writeJSON(w, http.StatusCreated, map[string]any{
			"report":      report,
			"chain":       actors,
			"transaction": hops,
			"traceId":     traceID,
		})
	})))

	// GET /api/chain-events — read by the React Chain Viewer UI.
	mux.HandleFunc("GET /api/chain-events", func(w http.ResponseWriter, _ *http.Request) {
		events, reports, agents := store.Snapshot()
		allowedCount := 0
		deniedCount := 0
		traces := map[string]struct{}{}
		for _, ev := range events {
			if ev.Allowed {
				allowedCount++
			} else {
				deniedCount++
			}
			if ev.TraceID != "" {
				traces[ev.TraceID] = struct{}{}
			}
		}
		traceList := make([]string, 0, len(traces))
		for t := range traces {
			traceList = append(traceList, t)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"events":  events,
			"reports": reports,
			"agents":  agents,
			"summary": map[string]any{
				"total":   len(events),
				"allowed": allowedCount,
				"denied":  deniedCount,
				"traces":  traceList,
			},
		})
	})

	// POST /api/chain-events — allows the Crew service to record A2A card
	// checks, Ask API denials, and agent budget snapshots alongside HTTP calls.
	mux.HandleFunc("POST /api/chain-events", func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			Event  *ChainEvent     `json:"event"`
			Agents []AgentSnapshot `json:"agents"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_json"})
			return
		}
		if payload.Event != nil {
			store.AddEvent(*payload.Event)
			logChain(*payload.Event)
		}
		if len(payload.Agents) > 0 {
			store.UpdateAgents(payload.Agents)
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"accepted": true})
	})

	mux.HandleFunc("DELETE /api/chain-events", func(w http.ResponseWriter, _ *http.Request) {
		store.Clear()
		writeJSON(w, http.StatusOK, map[string]any{"cleared": true})
	})

	port := envOr("PORT", "8080")
	log.Printf("Northwind Document Service listening on http://localhost:%s (audience=%s)", port, audience)
	if issuer == "" {
		log.Printf("WARNING: LUMOAUTH_ORG_ID is unset. Run `npm run seed` and copy values into .env.")
	}
	log.Fatal(http.ListenAndServe(":"+port, withCORS(mux)))
}

func handleProtectedRead(
	w http.ResponseWriter,
	r *http.Request,
	requiredScope, kind, purpose string,
	hopServices []string,
	directory map[string]AgentMeta,
	txnManager *TransactionTokenManager,
	store *EventStore,
	dataFn func(*http.Request) any,
) {
	claims, _ := lumoauth.AccessTokenFromContext(r.Context())
	rawToken := bearerToken(r)
	traceparent := r.Header.Get("traceparent")
	traceID := ParseTraceID(traceparent)

	actors, rawChain, chainErr := ExtractDelegationChain(claims, directory)
	if chainErr != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error":             "invalid_delegation_chain",
			"error_description": chainErr.Error(),
		})
		return
	}

	header, payload := DecodeTokenParts(rawToken)
	accessSummary := &TokenSummary{
		Title:    fmt.Sprintf("Delegated access token (%s)", claims.Scope),
		Verified: true,
		Header:   header,
		Payload:  payload,
	}

	if !claims.HasScope(requiredScope) {
		reason := fmt.Sprintf(
			"insufficient_scope: caller holds [%s], requires %s",
			strings.Join(claims.Scopes(), ", "),
			requiredScope,
		)
		event := ChainEvent{
			Kind:              "capability_denial",
			Method:            r.Method,
			Path:              r.URL.Path,
			Status:            http.StatusForbidden,
			Allowed:           false,
			Reason:            reason,
			TraceID:           traceID,
			Traceparent:       traceparent,
			Subject:           claims.Subject,
			SubjectLabel:      "Analyst (" + claims.Subject + ")",
			Actors:            actors,
			RawActorChain:     rawChain,
			Scopes:            claims.Scopes(),
			RequiredScope:     requiredScope,
			AccessTokenClaims: accessSummary,
			Steps: []FlowStep{{
				ID:          fmt.Sprintf("deny-%d", time.Now().UnixNano()),
				Title:       fmt.Sprintf("Document service refuses %s %s", r.Method, r.URL.Path),
				State:       "failed",
				Request:     &FlowRequest{Method: r.Method, URL: r.URL.Path},
				Status:      http.StatusForbidden,
				Error:       reason,
				TokenClaims: accessSummary,
				DocsHref:    "https://docs.lumoauth.dev/agents/delegation",
			}},
		}
		store.AddEvent(event)
		logChain(event)
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error":             "insufficient_scope",
			"error_description": reason,
			"required_scope":    requiredScope,
			"chain":             actors,
			"traceId":           traceID,
		})
		return
	}

	hops, txnSummary, txnErr := txnManager.RunInternalHops(
		r.Context(),
		rawToken,
		purpose,
		requiredScope,
		traceparent,
		hopServices,
	)

	steps := []FlowStep{
		{
			ID:          fmt.Sprintf("verify-%d", time.Now().UnixNano()),
			Title:       fmt.Sprintf("Document service verifies delegated token for %s", requiredScope),
			State:       "done",
			Request:     &FlowRequest{Method: r.Method, URL: r.URL.Path},
			Status:      http.StatusOK,
			Note:        fmt.Sprintf("Verified signature, audience, scope %s, and %d-actor RFC 8693 chain.", requiredScope, len(actors)),
			TokenClaims: accessSummary,
			DocsHref:    "https://docs.lumoauth.dev/agents/delegation",
		},
	}
	if txnSummary != nil {
		steps = append(steps, FlowStep{
			ID:          fmt.Sprintf("txn-%d", time.Now().UnixNano()),
			Title:       fmt.Sprintf("Internal services verify short-lived transaction token (%d hops)", len(hops)),
			State:       "done",
			Request:     &FlowRequest{Method: "POST", URL: "/oauth/token (txn_token)"},
			Status:      http.StatusOK,
			Note:        fmt.Sprintf("Exchanged for txn_token+jwt scoped to %s and verified across %s.", requiredScope, strings.Join(hopServices, " -> ")),
			TokenClaims: txnSummary,
			DocsHref:    "https://docs.lumoauth.dev/agents/delegation",
		})
	} else if txnErr != nil {
		steps = append(steps, FlowStep{
			ID:       fmt.Sprintf("txn-err-%d", time.Now().UnixNano()),
			Title:    "Transaction token exchange for internal hops",
			State:    "failed",
			Request:  &FlowRequest{Method: "POST", URL: "/oauth/token (txn_token)"},
			Status:   http.StatusBadGateway,
			Error:    txnErr.Error(),
			DocsHref: "https://docs.lumoauth.dev/agents/delegation",
		})
	}

	event := ChainEvent{
		Kind:              kind,
		Method:            r.Method,
		Path:              r.URL.Path,
		Status:            http.StatusOK,
		Allowed:           true,
		TraceID:           traceID,
		Traceparent:       traceparent,
		Subject:           claims.Subject,
		SubjectLabel:      "Analyst (" + claims.Subject + ")",
		Actors:            actors,
		RawActorChain:     rawChain,
		Scopes:            claims.Scopes(),
		RequiredScope:     requiredScope,
		TransactionHops:   hops,
		AccessTokenClaims: accessSummary,
		TxnTokenClaims:    txnSummary,
		Steps:             steps,
	}
	store.AddEvent(event)
	logChain(event)

	writeJSON(w, http.StatusOK, map[string]any{
		"data":        dataFn(r),
		"subject":     claims.Subject,
		"scopes":      claims.Scopes(),
		"chain":       actors,
		"transaction": hops,
		"traceId":     traceID,
	})
}

func buildAgentDirectory() map[string]AgentMeta {
	dir := map[string]AgentMeta{}
	entries := []AgentMeta{
		{
			Key:          "coordinator",
			ID:           strings.TrimSpace(os.Getenv("COORDINATOR_CLIENT_ID")),
			Name:         "Research Coordinator",
			Capabilities: []string{"documents:read", "warehouse:query", "reports:write"},
		},
		{
			Key:          "searcher",
			ID:           strings.TrimSpace(os.Getenv("SEARCHER_CLIENT_ID")),
			Name:         "Document Searcher",
			Capabilities: []string{"documents:read"},
		},
		{
			Key:          "warehouse-reader",
			ID:           strings.TrimSpace(os.Getenv("WAREHOUSE_READER_CLIENT_ID")),
			Name:         "Warehouse Reader",
			Capabilities: []string{"warehouse:query"},
		},
		{
			Key:          "writer",
			ID:           strings.TrimSpace(os.Getenv("WRITER_CLIENT_ID")),
			Name:         "Report Writer",
			Capabilities: []string{"reports:write"},
		},
	}
	for _, meta := range entries {
		dir[meta.Key] = meta
		if meta.ID != "" {
			dir[meta.ID] = meta
			dir["agent_"+meta.ID] = meta
			dir["agent:"+meta.ID] = meta
		}
	}
	return dir
}

func logChain(ev ChainEvent) {
	labels := make([]string, 0, len(ev.Actors)+1)
	labels = append(labels, "Analyst("+ev.Subject+")")
	for _, a := range ev.Actors {
		labels = append(labels, fmt.Sprintf("%s(%s)", a.Label, a.ID))
	}
	verdict := "ALLOW"
	if !ev.Allowed {
		verdict = "DENY"
	}
	log.Printf(
		"[%s] %s %s -> %d | chain: %s | scopes: [%s] | trace: %s",
		verdict,
		ev.Method,
		ev.Path,
		ev.Status,
		strings.Join(labels, " -> "),
		strings.Join(ev.Scopes, ", "),
		ev.TraceID,
	)
}

func bearerToken(r *http.Request) string {
	_, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	return strings.TrimSpace(token)
}

func envOr(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, traceparent, tracestate")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
