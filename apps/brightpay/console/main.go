package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"html/template"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"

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
	WebOrigin      string
}

type PageData struct {
	Configured    bool
	Missing       []MissingSetting
	Issuer        string
	CustomerEmail string
	WebOrigin     string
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
		WebOrigin:      strings.TrimRight(envOr("WEB_ORIGIN", "http://localhost:5173"), "/"),
	}
}

func checkMissing(cfg ConsoleConfig) []MissingSetting {
	slug := cfg.OrgID
	if slug == "" {
		slug = "<org>"
	}
	portalClients := fmt.Sprintf("%s/orgs/%s/portal/clients", cfg.LumoAuthURL, slug)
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
			PortalURL:   portalClients,
		})
	}
	if cfg.CIBASecret == "" {
		missing = append(missing, MissingSetting{
			Name:        "CIBA_CLIENT_SECRET",
			Description: "Client secret of the Brightpay Call Centre CIBA application (run node seed/seed.mjs --new-secret if needed).",
			PortalURL:   portalClients,
		})
	}
	return missing
}

func main() {
	cfg := loadConsoleConfig()
	missing := checkMissing(cfg)
	issuer := ""
	if cfg.OrgID != "" {
		issuer = lumoauth.IssuerFor(cfg.LumoAuthURL, cfg.OrgID)
	}
	manager := NewCIBAManager(issuer, cfg.CIBAClientID, cfg.CIBASecret, cfg.PaymentsAPIURL)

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

	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		reqs, steps := manager.Snapshot()
		data := PageData{
			Configured:    len(missing) == 0,
			Missing:       missing,
			Issuer:        issuer,
			CustomerEmail: cfg.CustomerEmail,
			WebOrigin:     cfg.WebOrigin,
			FlashError:    r.URL.Query().Get("error"),
			Requests:      reqs,
			Steps:         steps,
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if err := tmpl.Execute(w, data); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
		}
	})

	mux.HandleFunc("POST /ciba/start", func(w http.ResponseWriter, r *http.Request) {
		if len(missing) > 0 {
			http.Redirect(w, r, "/?error=Configure+CIBA+settings+first", http.StatusSeeOther)
			return
		}
		if err := r.ParseForm(); err != nil {
			http.Redirect(w, r, "/?error=Invalid+form+submission", http.StatusSeeOther)
			return
		}
		email := strings.TrimSpace(r.FormValue("customer_email"))
		payee := strings.TrimSpace(r.FormValue("payee"))
		ref := strings.TrimSpace(r.FormValue("reference"))
		amountStr := strings.TrimSpace(r.FormValue("amount"))
		binding := strings.TrimSpace(r.FormValue("binding_message"))

		amountFloat, err := strconv.ParseFloat(amountStr, 64)
		if err != nil || amountFloat <= 0 || email == "" || payee == "" {
			http.Redirect(w, r, "/?error=Customer+email,+payee,+and+positive+amount+are+required", http.StatusSeeOther)
			return
		}
		amountCents := int64(math.Round(amountFloat * 100))
		if ref == "" {
			ref = "CALL-4821"
		}
		if _, err := manager.Start(r.Context(), email, payee, ref, amountCents, binding); err != nil {
			http.Redirect(w, r, "/?error="+strings.ReplaceAll(err.Error(), " ", "+"), http.StatusSeeOther)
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
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}

func envOr(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}
