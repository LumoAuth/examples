// A net/http app with sign-in: the hosted sign-in page, a cookie session, a
// protected page, a protected API route and sign-out.
//
//	go run ./sign-in/go/go
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

const sessionCookie = "lumo_session"

func main() {
	appURL := strings.TrimRight(os.Getenv("APP_URL"), "/")
	if appURL == "" {
		appURL = "http://localhost:3000"
	}
	address, err := url.Parse(appURL)
	if err != nil {
		log.Fatal(err)
	}

	// The address of LumoAuth and the organization come from LUMOAUTH_URL and
	// LUMOAUTH_ORG_ID.
	auth, err := lumoauth.NewWebAuth(lumoauth.WebConfig{
		ClientID:      os.Getenv("LUMOAUTH_CLIENT_ID"),
		ClientSecret:  os.Getenv("LUMOAUTH_CLIENT_SECRET"),
		SessionSecret: os.Getenv("SESSION_SECRET"),
		CallbackPath:  "/auth/callback",
		CookieName:    sessionCookie,
		// A browser sends a Secure cookie only over HTTPS.
		CookieSecure: lumoauth.Bool(address.Scheme == "https"),
	})
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()

	// Adds /auth/login, /auth/callback and /auth/logout.
	mux.Handle("/auth/", auth.Router())

	// A public page. UserFromContext returns nil when nobody is signed in.
	mux.HandleFunc("/{$}", func(rw http.ResponseWriter, req *http.Request) {
		rw.Header().Set("Content-Type", "text/html; charset=utf-8")
		user := lumoauth.UserFromContext(req.Context())
		if user == nil {
			fmt.Fprint(rw, `<p>Nobody is signed in.</p><a href="/auth/login">Sign in</a>`)
			return
		}
		fmt.Fprintf(rw, `<p>Signed in as %s.</p><p><a href="/dashboard">Dashboard</a> · <a href="/api/me">Profile as JSON</a> · <a href="/signout">Sign out</a></p>`, user.Email)
	})

	// A protected page: RequireAuthRedirect sends a signed-out visitor to
	// sign-in and brings the person back here.
	dashboard := http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		rw.Header().Set("Content-Type", "text/html; charset=utf-8")
		user := lumoauth.UserFromContext(req.Context())
		fmt.Fprintf(rw, `<h1>Dashboard</h1><p>User ID: %s</p><a href="/">Home</a>`, user.Sub)
	})
	mux.Handle("/dashboard", auth.RequireAuthRedirect("/auth/login")(dashboard))

	// A protected API route: RequireAuth answers 401 without a session.
	me := http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		user := lumoauth.UserFromContext(req.Context())
		rw.Header().Set("Content-Type", "application/json")
		json.NewEncoder(rw).Encode(map[string]string{"sub": user.Sub, "email": user.Email, "name": user.Name})
	})
	mux.Handle("/api/me", auth.RequireAuth(me))

	// /auth/logout of the router ends only the session of this app. This route
	// also ends the session at LumoAuth: it sends the browser to the logout
	// endpoint with the ID token, and LumoAuth sends it back to the home page.
	mux.HandleFunc("/signout", func(rw http.ResponseWriter, req *http.Request) {
		tokens := lumoauth.TokensFromContext(req.Context())
		if tokens == nil {
			http.Redirect(rw, req, "/", http.StatusFound)
			return
		}
		// What /auth/logout does: revoke the refresh token, expire the cookie.
		_ = auth.Client().Auth.Revoke(req.Context(), lumoauth.RevokeParams{
			Token:         tokens.RefreshToken,
			TokenTypeHint: "refresh_token",
			ClientID:      os.Getenv("LUMOAUTH_CLIENT_ID"),
			ClientSecret:  os.Getenv("LUMOAUTH_CLIENT_SECRET"),
		})
		http.SetCookie(rw, &http.Cookie{Name: sessionCookie, Path: "/", MaxAge: -1})

		logout, err := auth.Client().OrgPath("/oauth/logout")
		if err != nil {
			http.Error(rw, err.Error(), http.StatusInternalServerError)
			return
		}
		query := url.Values{"id_token_hint": {tokens.IDToken}, "post_logout_redirect_uri": {appURL + "/"}}
		http.Redirect(rw, req, auth.Client().BaseURL()+logout+"?"+query.Encode(), http.StatusFound)
	})

	// Middleware reads the session and puts the person on the context of
	// every request. It does not refuse anybody.
	log.Printf("Listening on %s", appURL)
	log.Fatal(http.ListenAndServe(address.Host, auth.Middleware(mux)))
}
