package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jws"
	"github.com/lestrrat-go/jwx/v2/jwt"
	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// TokenGuard verifies DPoP-bound agent access tokens, production approval tokens,
// and signed-in operator access tokens for the Fleet Console.
type TokenGuard struct {
	issuer      string
	orgID       string
	resourceURI string
	jwksURL     string
	keys        *jwk.Cache
	replayCache *lumoauth.MemoryReplayCache
	revocations *RevocationCache
}

// VerifiedApproval holds the claims extracted from an approved production JIT/CIBA token.
type VerifiedApproval struct {
	Subject              string
	AgentID              string
	RequestID            string
	AuthorizationDetails []map[string]any
}

func NewTokenGuard(issuer, orgID, resourceURI, jwksURL string, keys *jwk.Cache, revocations *RevocationCache) *TokenGuard {
	return &TokenGuard{
		issuer:      strings.TrimRight(issuer, "/"),
		orgID:       orgID,
		resourceURI: resourceURI,
		jwksURL:     jwksURL,
		keys:        keys,
		replayCache: lumoauth.NewMemoryReplayCache(),
		revocations: revocations,
	}
}

// VerifyAgentRequest validates the DPoP-bound access token and its RFC 9449 proof,
// then checks the local CAEP revocation cache before allowing the request through.
func (g *TokenGuard) VerifyAgentRequest(r *http.Request) (*lumoauth.AccessTokenClaims, error) {
	scheme, rawToken, found := strings.Cut(r.Header.Get("Authorization"), " ")
	rawToken = strings.TrimSpace(rawToken)
	if !found || rawToken == "" || !strings.EqualFold(scheme, lumoauth.DPoPTokenType) {
		return nil, errors.New("Authorization header must use the DPoP scheme")
	}

	claims, err := lumoauth.VerifyAccessToken(r.Context(), rawToken, lumoauth.AccessTokenVerifyOptions{
		Issuer:      g.issuer,
		Resource:    g.resourceURI,
		RequireDPoP: true,
		DPoP:        lumoauth.DPoPRequestFromHTTP(r),
		ReplayCache: g.replayCache,
	})
	if err != nil {
		return nil, err
	}

	if rec, revoked := g.revocations.IsRevoked(claims.Subject, claims.IssuedAt); revoked {
		return nil, fmt.Errorf("token_revoked: subject %s was revoked by %s at %s", claims.Subject, rec.Reason, rec.RevokedAt.Format("15:04:05Z"))
	}
	for _, actor := range claims.ActorChain() {
		if rec, revoked := g.revocations.IsRevoked(actor, claims.IssuedAt); revoked {
			return nil, fmt.Errorf("token_revoked: actor %s was revoked by %s at %s", actor, rec.Reason, rec.RevokedAt.Format("15:04:05Z"))
		}
	}

	return claims, nil
}

// VerifyProductionApproval validates the signed JIT / CIBA approval JWT passed
// in X-LumoAuth-Approval-Token and confirms that it covers the requested service rollback.
func (g *TokenGuard) VerifyProductionApproval(ctx context.Context, rawToken, expectedAgentID, serviceName string) (*VerifiedApproval, error) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return nil, errors.New("missing X-LumoAuth-Approval-Token header")
	}

	msg, err := jws.Parse([]byte(rawToken))
	if err != nil {
		return nil, fmt.Errorf("malformed approval token: %w", err)
	}
	if len(msg.Signatures()) != 1 {
		return nil, errors.New("approval token must carry a single JWS signature")
	}
	typ := strings.ToUpper(msg.Signatures()[0].ProtectedHeaders().Type())
	if typ != "JWT" {
		return nil, fmt.Errorf("unexpected approval token typ %q: expected JWT", typ)
	}

	set, err := g.keys.Get(ctx, g.jwksURL)
	if err != nil {
		return nil, fmt.Errorf("failed to fetch issuer JWKS: %w", err)
	}

	tok, err := jwt.Parse(
		[]byte(rawToken),
		jwt.WithKeySet(set),
		jwt.WithIssuer(g.issuer),
		jwt.WithAudience(g.orgID),
		jwt.WithValidate(true),
	)
	if err != nil {
		return nil, fmt.Errorf("approval token signature or claim check failed: %w", err)
	}

	isJIT, _ := tok.Get("jit")
	if flag, ok := isJIT.(bool); !ok || !flag {
		return nil, errors.New("approval token is missing jit=true claim")
	}

	if rec, revoked := g.revocations.IsRevoked(tok.Subject(), tok.IssuedAt().Unix()); revoked {
		return nil, fmt.Errorf("approver %s session was revoked (%s)", tok.Subject(), rec.Reason)
	}

	permsRaw, ok := tok.Get("permissions")
	if !ok {
		return nil, errors.New("approval token is missing permissions claim")
	}
	perms, ok := permsRaw.(map[string]any)
	if !ok {
		return nil, errors.New("approval token permissions claim must be an object")
	}

	tokenAgentID, _ := perms["agent_id"].(string)
	if tokenAgentID == "" || tokenAgentID != expectedAgentID {
		return nil, fmt.Errorf("approval token belongs to agent %q, not %q", tokenAgentID, expectedAgentID)
	}

	detailsRaw, _ := perms["authorization_details"].([]any)
	details := make([]map[string]any, 0, len(detailsRaw))
	covered := false
	for _, entry := range detailsRaw {
		item, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		details = append(details, item)
		if detailCoversRollback(item, serviceName) {
			covered = true
		}
	}
	if !covered {
		return nil, fmt.Errorf("approval token authorization_details do not cover deployments rollback for %s", serviceName)
	}

	reqID, _ := tok.Get("jit_request_id")
	reqIDStr, _ := reqID.(string)

	return &VerifiedApproval{
		Subject:              tok.Subject(),
		AgentID:              tokenAgentID,
		RequestID:            reqIDStr,
		AuthorizationDetails: details,
	}, nil
}

// VerifyOperatorBearer validates the signed-in engineer's LumoAuth access token
// for Fleet Console API calls.
func (g *TokenGuard) VerifyOperatorBearer(ctx context.Context, authHeader string) (string, error) {
	scheme, rawToken, found := strings.Cut(authHeader, " ")
	rawToken = strings.TrimSpace(rawToken)
	if !found || rawToken == "" || !strings.EqualFold(scheme, "Bearer") {
		return "", errors.New("missing Bearer access token")
	}

	set, err := g.keys.Get(ctx, g.jwksURL)
	if err != nil {
		return "", fmt.Errorf("failed to fetch issuer JWKS: %w", err)
	}

	tok, err := jwt.Parse(
		[]byte(rawToken),
		jwt.WithKeySet(set),
		jwt.WithIssuer(g.issuer),
		jwt.WithValidate(true),
	)
	if err != nil {
		return "", fmt.Errorf("operator token verification failed: %w", err)
	}

	if rec, revoked := g.revocations.IsRevoked(tok.Subject(), tok.IssuedAt().Unix()); revoked {
		return "", fmt.Errorf("operator session revoked (%s)", rec.Reason)
	}

	return tok.Subject(), nil
}

func detailCoversRollback(detail map[string]any, serviceName string) bool {
	detailType, _ := detail["type"].(string)
	if detailType != "deployments" && detailType != "*" {
		return false
	}

	identifier, _ := detail["identifier"].(string)
	if identifier != "" && identifier != serviceName && identifier != "*" {
		return false
	}

	actionsRaw, ok := detail["actions"].([]any)
	if !ok {
		return false
	}
	for _, action := range actionsRaw {
		if str, ok := action.(string); ok && (str == "rollback" || str == "*") {
			return true
		}
	}
	return false
}

// extractAgentID strips LumoAuth's "agent_" prefix from an agent access token subject.
func extractAgentID(claims *lumoauth.AccessTokenClaims) string {
	if claims.ClientID != "" && strings.HasPrefix(claims.ClientID, "agt_") {
		return claims.ClientID
	}
	if strings.HasPrefix(claims.Subject, "agent_") {
		return strings.TrimPrefix(claims.Subject, "agent_")
	}
	return claims.Subject
}
