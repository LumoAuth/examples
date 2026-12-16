package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	lumoauth "github.com/lumoauth/lumo-auth-go"
)

// The permission that a person needs to use the Fleet Console and to approve
// a production rollback. `npm run seed` creates it with the role Fleet operator.
const operatorPermission = "fleet.operate"

var errMissingApproval = errors.New("a production rollback needs the token of an approved request in X-LumoAuth-Approval-Token")

// TokenGuard verifies the three kinds of token that reach this service: the
// DPoP-bound access tokens of the agents, the approval tokens, and the access
// tokens of the people who use the Fleet Console.
type TokenGuard struct {
	issuer          string
	resourceURI     string
	consoleClientID string
	lumo            *lumoauth.Client
	replayCache     *lumoauth.MemoryReplayCache
	revocations     *RevocationCache
}

// authError is the answer to a request that is refused.
type authError struct {
	status  int
	code    string
	message string
}

func (e *authError) Error() string { return e.code + ": " + e.message }

// VerifyAgent checks the access token of an agent and its DPoP proof, then the
// list of revoked agents that LumoAuth keeps current with CAEP events.
func (g *TokenGuard) VerifyAgent(r *http.Request, scope string) (*lumoauth.AccessTokenClaims, error) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	token = strings.TrimSpace(token)
	if token == "" || !strings.EqualFold(scheme, lumoauth.DPoPTokenType) {
		return nil, &authError{http.StatusUnauthorized, "invalid_token", "send the access token with the DPoP scheme and a DPoP proof"}
	}

	claims, err := lumoauth.VerifyAccessToken(r.Context(), token, lumoauth.AccessTokenVerifyOptions{
		Issuer:      g.issuer,
		Resource:    g.resourceURI,
		RequireDPoP: true,
		DPoP:        lumoauth.DPoPRequestFromHTTP(r),
		ReplayCache: g.replayCache,
	})
	if err != nil {
		return nil, &authError{http.StatusUnauthorized, "invalid_token", err.Error()}
	}
	if !claims.IsAgent || len(claims.ActorChain()) > 0 {
		return nil, &authError{http.StatusForbidden, "access_denied", "this endpoint accepts only an agent that acts for itself"}
	}
	if rec, revoked := g.revocations.IsRevoked(claims.Subject, claims.IssuedAt); revoked {
		return nil, &authError{http.StatusUnauthorized, "token_revoked",
			fmt.Sprintf("%s was revoked at %s (%s)", claims.Subject, rec.RevokedAt.Format(time.RFC3339), rec.Reason)}
	}
	if !claims.HasScope(scope) {
		return nil, &authError{http.StatusForbidden, "insufficient_scope", "the token does not carry the scope " + scope}
	}
	return claims, nil
}

// VerifyApproval checks the JIT token that LumoAuth issued after a person
// approved the rollback. The token must belong to the calling agent and cover
// a rollback of exactly this service.
func (g *TokenGuard) VerifyApproval(ctx context.Context, rawToken string, agent *lumoauth.AccessTokenClaims, service string) (*lumoauth.JitTokenClaims, error) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return nil, errMissingApproval
	}
	approval, err := lumoauth.VerifyJitToken(ctx, rawToken, lumoauth.JitTokenVerifyOptions{
		Issuer:        g.issuer,
		ExpectedAgent: agent.Subject,
		RequiredDetails: []map[string]any{{
			"type":       "deployments",
			"actions":    []string{"rollback"},
			"identifier": service,
		}},
	})
	if err != nil {
		return nil, err
	}
	if rec, revoked := g.revocations.IsRevoked(approval.JTI, 0); revoked {
		return nil, fmt.Errorf("the approval was revoked at %s", rec.RevokedAt.Format(time.RFC3339))
	}
	// An approval with the agent as its subject names no person.
	if strings.HasPrefix(approval.Subject, "agent_") {
		return nil, errors.New("the approval was not given by a person")
	}
	allowed, err := g.mayOperate(ctx, approval.Subject)
	if err != nil {
		return nil, fmt.Errorf("could not check the permission of the approver: %w", err)
	}
	if !allowed {
		return nil, fmt.Errorf("the approver does not hold %s", operatorPermission)
	}
	return approval, nil
}

// VerifyOperator checks the access token of a person who is signed in to the
// Fleet Console, and asks LumoAuth whether that person may operate the fleet.
func (g *TokenGuard) VerifyOperator(r *http.Request) (string, error) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	token = strings.TrimSpace(token)
	if token == "" || !strings.EqualFold(scheme, "Bearer") {
		return "", &authError{http.StatusUnauthorized, "invalid_token", "sign in to the Fleet Console first"}
	}
	claims, err := lumoauth.VerifyAccessToken(r.Context(), token, lumoauth.AccessTokenVerifyOptions{
		Issuer:   g.issuer,
		Resource: g.resourceURI,
	})
	if err != nil {
		return "", &authError{http.StatusUnauthorized, "invalid_token", err.Error()}
	}
	// Only a token that a person obtained in the Fleet Console. A token of an
	// agent, or of another application, has the same issuer and key.
	if claims.IsAgent || claims.Act != nil || g.consoleClientID == "" || claims.ClientID != g.consoleClientID {
		return "", &authError{http.StatusForbidden, "access_denied", "this token was not issued to a person in the Fleet Console"}
	}
	allowed, err := g.mayOperate(r.Context(), claims.Subject)
	if err != nil {
		return "", &authError{http.StatusBadGateway, "permission_check_failed", err.Error()}
	}
	if !allowed {
		return "", &authError{http.StatusForbidden, "access_denied", "your account does not hold the permission " + operatorPermission}
	}
	return claims.Subject, nil
}

func (g *TokenGuard) mayOperate(ctx context.Context, userID string) (bool, error) {
	return g.lumo.Permissions.Check(ctx, operatorPermission, &lumoauth.CheckOptions{UserID: userID})
}

// agentIDOf returns the agent ID ("agt_…") of a verified agent token.
func agentIDOf(claims *lumoauth.AccessTokenClaims) string {
	return strings.TrimPrefix(claims.Subject, "agent_")
}
