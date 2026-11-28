"""The Ledger API. It accepts only tokens that are bound to a key: each
request carries a new DPoP proof, signed with the key of the token.
"""
import json
import secrets
from http.server import BaseHTTPRequestHandler

from lumoauth import AccessTokenVerifier, DpopRequest, LumoAuth, LumoAuthTokenError

verifier = AccessTokenVerifier(
    LumoAuth().issuer,  # from LUMOAUTH_URL and LUMOAUTH_ORG_ID
    "https://ledger.example.com",
    # A valid token that is not bound to a key is refused too.
    require_dpop=True,
)

# The API hands out a nonce, so that a proof made in advance is of no use.
# A real API changes the value every few minutes.
nonce = secrets.token_urlsafe(16)


class LedgerApi(BaseHTTPRequestHandler):
    def do_GET(self):
        scheme, _, token = (self.headers.get("Authorization") or "").partition(" ")
        request = DpopRequest(
            method="GET",
            url=f"http://{self.headers['Host']}{self.path}",
            proof=self.headers.get("DPoP"),
            scheme=scheme,
            nonce=nonce,
        )
        try:
            # The verifier checks the token, the proof, the binding of the
            # token to the key of the proof, and that the proof is new.
            claims = verifier.verify(token, dpop=request)
        except LumoAuthTokenError as error:
            # A proof without the current nonce gets the nonce, and the client tries again.
            if error.code == "DPOP_USE_NONCE":
                return self.answer(401, {"error": "use_dpop_nonce"}, 'DPoP error="use_dpop_nonce"', nonce)
            return self.answer(401, {"error": error.error, "error_description": error.message}, error.www_authenticate)
        self.answer(200, {"balance": 1250, "client": claims.client_id})

    def answer(self, status, body, challenge=None, new_nonce=None):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        if challenge:
            self.send_header("WWW-Authenticate", challenge)
        if new_nonce:
            self.send_header("DPoP-Nonce", new_nonce)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def log_message(self, *args):
        pass
