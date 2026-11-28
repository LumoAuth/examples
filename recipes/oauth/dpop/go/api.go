// The Ledger API. It accepts only tokens that are bound to a key: each
// request carries a new DPoP proof, signed with the key of the token.
package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// The API hands out a nonce, so that a proof made in advance is of no use.
// A real API changes the value every few minutes.
var nonce = func() string {
	bytes := make([]byte, 16)
	rand.Read(bytes)
	return base64.RawURLEncoding.EncodeToString(bytes)
}()

func newLedgerAPI(issuer string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A proof without the current nonce gets the nonce, and the client
		// tries again. The SDK has no nonce option, so the API reads the
		// claim itself; the verification below checks the signature.
		proof := r.Header.Get(lumoauth.DPoPHeader)
		if proof != "" && proofNonce(proof) != nonce {
			w.Header().Set(lumoauth.DPoPNonceHeader, nonce)
			refuse(w, "use_dpop_nonce", "Send a new proof with this nonce.")
			return
		}

		// The verifier checks the token, the proof, the binding of the token
		// to the key of the proof, and that the proof was not used before.
		_, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		claims, err := lumoauth.VerifyAccessToken(r.Context(), token, lumoauth.AccessTokenVerifyOptions{
			Issuer:   issuer,
			Resource: "https://ledger.example.com",
			// A valid token that is not bound to a key is refused too.
			RequireDPoP: true,
			DPoP:        lumoauth.DPoPRequestFromHTTP(r),
		})
		if err != nil {
			switch lumoauth.RejectionReason(err) {
			case lumoauth.TokenRejectedDPoPProof, lumoauth.TokenRejectedDPoPBinding, lumoauth.TokenRejectedDPoPReplay:
				refuse(w, "invalid_dpop_proof", err.Error())
			default:
				refuse(w, "invalid_token", err.Error())
			}
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"balance": 1250, "client": claims.ClientID})
	})
}

func refuse(w http.ResponseWriter, code, description string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("WWW-Authenticate", `DPoP error="`+code+`"`)
	w.WriteHeader(http.StatusUnauthorized)
	json.NewEncoder(w).Encode(map[string]string{"error": code, "error_description": description})
}

// proofNonce reads the nonce claim of a proof, without verifying it.
func proofNonce(proof string) string {
	var claims struct {
		Nonce string `json:"nonce"`
	}
	jwtPayload(proof, &claims)
	return claims.Nonce
}

// jwtPayload decodes the claims of a JWT WITHOUT verifying its signature.
func jwtPayload(token string, into any) {
	parts := strings.Split(token, ".")
	if len(parts) == 3 {
		payload, _ := base64.RawURLEncoding.DecodeString(parts[1])
		json.Unmarshal(payload, into)
	}
}
