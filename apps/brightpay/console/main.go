package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"html/template"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

//go:embed templates/index.html
var templateFS embed.FS

type MissingSetting struct {
	Name        string
	Description string
	PortalURL   string
}

type ConsoleConfig struct {
	Port           string
	LumoAuthURL    string
	OrgID          string
	CIBAClientID   string
	CIBASecret     string
	CustomerEmail  string
	PaymentsAPIURL string
	Resource       string
	WebOrigin      string
}

type PageData struct {
	Configured    bool
	Missing       []MissingSetting
	Issuer        string
	CustomerEmail string
	WebOrigin     string
	ApprovalURL   string
	FlashError    string
	Requests      []CIBARequest
	Steps         []TraceStep
}

func loadConsoleConfig() ConsoleConfig {
	return ConsoleConfig{
		Port:           envOr("PORT", envOr("CONSOLE_PORT", "8082")),
		LumoAuthURL:    strings.TrimRight(envOr("LUMOAUTH_URL", "https://app.lumoauth.dev"), "/"),
		OrgID:          strings.TrimSpace(os.Getenv("LUMOAUTH_ORG_ID")),
		CIBAClientID:   strings.TrimSpace(os.Getenv("CIBA_CLIENT_ID")),
		CIBASecret:     strings.TrimSpace(os.Getenv("CIBA_CLIENT_SECRET")),
		CustomerEmail:  envOr("CUSTOMER_EMAIL", "maya.chen@example.com"),
		PaymentsAPIURL: strings.TrimRight(envOr("PAYMENTS_API_URL", "http://localhost:8080"), "/"),
		Resource:       envOr("PAYMENTS_API_RESOURCE", "https://payments.brightpay.example.test"),
		WebOrigin:      strings.TrimRight(envOr("WEB_ORIGIN", "http://localhost:5173"), "/"),
	}
}

func checkMissing(cfg ConsoleConfig) []MissingSetting {
	slug := cfg.OrgID
	if slug == "" {
		slug = "<org>"
	}
	portalApplications := fmt.Sprintf("%s/orgs/%s/portal/applications", cfg.LumoAuthURL, slug)
	var missing []MissingSetting
	if cfg.OrgID == "" || cfg.OrgID == "your-sandbox-org" {
		missing = append(missing, MissingSetting{
			Name:        "LUMOAUTH_ORG_ID",
			Description: "Slug of your LumoAuth sandbox organization.",
			PortalURL:   cfg.LumoAuthURL,
		})
	}
	if cfg.CIBAClientID == "" {
		missing = append(missing, MissingSetting{
			Name:        "CIBA_CLIENT_ID",
			Description: "Client ID of the Brightpay Call Centre CIBA application (created by npm run seed).",
			PortalURL:   portalApplications,
		})
	}
	if cfg.CIBASecret == "" {
		missing = append(missing, MissingSetting{
			Name:        "CIBA_CLIENT_SECRET",
			Description: "Client secret of the Brightpay Call Centre CIBA application (run node seed/seed.mjs --new-secret if needed).",
			PortalURL:   portalApplications,
		})
	}
	return missing
}

// maxAmountCents keeps the amount in a range that a person can check ($1,000,000).
const maxAmountCents = 100_000_000

// sameOrigin accepts a form post only from the console's own page. Browsers send
// the Origin header with every POST.
func sameOrigin(r *http.Request) bool {
	origin, err := url.Parse(r.Header.Get("Origin"))
	return err == nil && origin.Host != "" && origin.Host == r.Host
}

func main() {
	cfg := loadConsoleConfig()
	missing := checkMissing(cfg)
	issuer := ""
	if cfg.OrgID != "" {
		issuer = lumoauth.IssuerFor(cfg.LumoAuthURL, cfg.OrgID)
	}
	manager, err := NewCIBAManager(issuer, cfg.CIBAClientID, cfg.CIBASecret, cfg.PaymentsAPIURL, cfg.Resource)
	if err != nil {
		log.Fatal(err)
	}

	tmpl := template.Must(template.ParseFS(templateFS, "templates/index.html"))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":     "ok",
			"service":    "brightpay-ciba-console",
			"configured": len(missing) == 0,
		})
	})

	render := func(w http.ResponseWriter, status int, flashError string) {
		reqs, steps := manager.Snapshot()
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(status)
		if err := tmpl.Execute(w, PageData{
			Configured:    len(missing) == 0,
			Missing:       missing,
			Issuer:        issuer,
			CustomerEmail: cfg.CustomerEmail,
			WebOrigin:     cfg.WebOrigin,
			ApprovalURL:   fmt.Sprintf("%s/orgs/%s/sign-in-requests", cfg.LumoAuthURL, cfg.OrgID),
			FlashError:    flashError,
			Requests:      reqs,
			Steps:         steps,
		}); err != nil {
			log.Printf("render: %v", err)
		}
	}

	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		render(w, http.StatusOK, "")
	})

	mux.HandleFunc("POST /ciba/start", func(w http.ResponseWriter, r *http.Request) {
		if !sameOrigin(r) {
			http.Error(w, "Start the payment from the console page.", http.StatusForbidden)
			return
		}
		if len(missing) > 0 {
			render(w, http.StatusServiceUnavailable, "Configure the CIBA settings first.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
		if err := r.ParseForm(); err != nil {
			render(w, http.StatusBadRequest, "The form could not be read.")
			return
		}
		email := strings.TrimSpace(r.PostFormValue("customer_email"))
		payee := strings.TrimSpace(r.PostFormValue("payee"))
		ref := strings.TrimSpace(r.PostFormValue("reference"))
		amount, err := strconv.ParseFloat(strings.TrimSpace(r.PostFormValue("amount")), 64)
		amountCents := int64(math.Round(amount * 100))
		if err != nil || amountCents <= 0 || amountCents > maxAmountCents || email == "" || payee == "" {
			render(w, http.StatusBadRequest, "Enter the customer's email address, a payee and a positive amount.")
			return
		}
		if ref == "" {
			ref = "CALL-4821"
		}
		if _, err := manager.Start(r.Context(), email, payee, ref, amountCents); err != nil {
			render(w, http.StatusBadGateway, err.Error())
			return
		}
		http.Redirect(w, r, "/", http.StatusSeeOther)
	})

	mux.HandleFunc("GET /ciba/status", func(w http.ResponseWriter, _ *http.Request) {
		reqs, steps := manager.Snapshot()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"requests": reqs,
			"steps":    steps,
		})
	})

	addr := ":" + cfg.Port
	log.Printf("Brightpay Call-Centre Console listening on http://localhost%s (configured=%v)", addr, len(missing) == 0)
	server := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	if err := server.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}

func envOr(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}
