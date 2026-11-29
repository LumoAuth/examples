// Receive webhooks from LumoAuth in net/http: verify the signature, answer at
// once, and ignore a repeat.
//
//	go run ./operations/receive-webhooks/go
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	secret = os.Getenv("LUMOAUTH_WEBHOOK_SECRET")
	// `lumo tunnel` prints a new signing secret each time it opens. Set
	// ALLOW_UNSIGNED=1 only with an older CLI that forwards unsigned events,
	// never on a deployed receiver.
	allowUnsigned = os.Getenv("ALLOW_UNSIGNED") == "1"

	// The delivery IDs that were handled. A real app keeps them in a store
	// that all its instances share, and removes them after a few days.
	seen   = map[string]bool{}
	seenMu sync.Mutex
)

// The clocks of two servers differ a little. Five minutes is a common limit.
const maxAge = 5 * time.Minute

// verify checks one signature header. It returns the delivery ID, or "".
func verify(header string, rawBody []byte) string {
	if header == "" || secret == "" {
		return ""
	}
	// The header is "kid=...,t=<unix time>,id=<delivery ID>,v1=<hex HMAC>".
	fields := map[string]string{}
	for _, field := range strings.Split(header, ",") {
		if name, value, ok := strings.Cut(field, "="); ok {
			fields[name] = value
		}
	}
	t, err := strconv.ParseInt(fields["t"], 10, 64)
	if err != nil || fields["id"] == "" {
		return ""
	}
	if age := time.Since(time.Unix(t, 0)); age > maxAge || age < -maxAge {
		return ""
	}

	// LumoAuth signs the time, the delivery ID and the body exactly as it was sent.
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(fields["t"] + "." + fields["id"] + "."))
	mac.Write(rawBody)
	given, err := hex.DecodeString(fields["v1"])
	if err != nil || !hmac.Equal(given, mac.Sum(nil)) {
		return ""
	}
	return fields["id"]
}

func webhooks(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	// The bytes of the body. A signature over parsed JSON that was written
	// out again would not match.
	rawBody, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		http.Error(w, "body too large", http.StatusRequestEntityTooLarge)
		return
	}

	var deliveryID string
	switch {
	case r.Header.Get("X-LumoAuth-Signature") != "":
		deliveryID = verify(r.Header.Get("X-LumoAuth-Signature"), rawBody)
		if deliveryID == "" {
			// For 24 hours after a rotation, the second header holds a signature
			// that was made with the secret from before the rotation.
			deliveryID = verify(r.Header.Get("X-LumoAuth-Signature-Previous"), rawBody)
		}
		if deliveryID == "" {
			fmt.Println("rejected: the signature does not match")
			answer(w, http.StatusUnauthorized, `{"error":"invalid_signature"}`)
			return
		}
	case allowUnsigned:
		deliveryID = r.Header.Get("X-LumoAuth-Delivery")
	default:
		fmt.Println("rejected: no signature")
		answer(w, http.StatusUnauthorized, `{"error":"missing_signature"}`)
		return
	}

	event := r.Header.Get("X-LumoAuth-Event")
	seenMu.Lock()
	repeat := seen[deliveryID]
	seen[deliveryID] = true
	seenMu.Unlock()
	if repeat {
		// A repeat is answered with 200 too, so that LumoAuth stops sending it.
		fmt.Printf("%s %s repeat, ignored\n", event, deliveryID)
		answer(w, http.StatusOK, `{"received":true}`)
		return
	}

	// Answer first: LumoAuth waits 5 seconds, then counts the delivery as failed.
	answer(w, http.StatusOK, `{"received":true}`)
	fmt.Printf("%s %s accepted\n", event, deliveryID)
	go handle(event, rawBody)
}

func answer(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	io.WriteString(w, body)
}

// handle is the work of your app. It runs after the answer.
func handle(event string, rawBody []byte) {
	// A delivery from LumoAuth wraps the event: { event, timestamp, tenant, data }.
	// The tunnel sends the inner object only.
	var body struct {
		Data     map[string]any `json:"data"`
		TargetID string         `json:"target_id"`
	}
	if err := json.Unmarshal(rawBody, &body); err != nil {
		return
	}
	if event == "user.created" {
		targetID := body.TargetID
		if id, ok := body.Data["target_id"].(string); ok {
			targetID = id
		}
		fmt.Printf("  new user: %s\n", targetID)
	}
}

func main() {
	if secret == "" && !allowUnsigned {
		log.Fatal("Set LUMOAUTH_WEBHOOK_SECRET, or ALLOW_UNSIGNED=1 for lumo tunnel.")
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	http.HandleFunc("/webhooks", webhooks)
	fmt.Printf("listening on http://localhost:%s/webhooks\n", port)
	log.Fatal(http.ListenAndServe("127.0.0.1:"+port, nil))
}
