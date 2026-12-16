"""Ask a person to approve one payment, not payments in general. The access
token then carries that payment, and the payments API reads it.

    python oauth/authorization-details/python/pay.py
"""
import base64
import hashlib
import os
import secrets
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

import requests
from lumoauth import LumoAuth, LumoAuthApiError, verify_access_token

lumo = LumoAuth()  # reads LUMOAUTH_URL and LUMOAUTH_ORG_ID
redirect_uri = os.environ.get("REDIRECT_URI", "http://localhost:3000/callback")
client_id, client_secret = os.environ["CLIENT_ID"], os.environ["CLIENT_SECRET"]

payment = {"type": "payment_initiation", "actions": ["initiate", "status"], "identifier": "INV-2048"}

verifier = secrets.token_urlsafe(32)
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
state = secrets.token_urlsafe(16)


def text(details):
    return "; ".join(f"{d['type']} {', '.join(d['actions'])} on {d['identifier']}" for d in details or []) or "nothing"


def authorize_url(details):
    return lumo.auth.authorization_url(
        client_id=client_id, redirect_uri=redirect_uri, scope="openid", state=state,
        code_challenge=challenge, authorization_details=details,
    )


def payments_api(token, action, invoice):
    """The payments API. It verifies the token, then looks for a detail that
    covers exactly this action on exactly this invoice."""
    claims = verify_access_token(token, issuer=lumo.issuer, resource=client_id)
    allowed = any(
        d.get("type") == "payment_initiation" and action in d.get("actions", []) and d.get("identifier") == invoice
        for d in claims.authorization_details
    )
    print(f"payments API: {action} {invoice} -> {'allowed' if allowed else 'refused'}")


class Callback(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.query = parse_qs(urlparse(self.path).query)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"Done. You can close this tab.")

    def log_message(self, *args):
        pass


# 1. The type does not list the action "refund". LumoAuth refuses the request
#    before anybody signs in, and sends the error to the redirect address.
early = requests.get(authorize_url([{**payment, "actions": ["refund"]}]), allow_redirects=False)
print(f"asking for a refund: {parse_qs(urlparse(early.headers['Location']).query)['error'][0]}")

# 2. The person signs in and approves this one payment.
server = HTTPServer(("localhost", urlparse(redirect_uri).port), Callback)
print(f"Open this address in a browser, sign in and approve:\n{authorize_url([payment])}\n", flush=True)
server.handle_request()
if server.query.get("state") != [state] or "code" not in server.query:
    raise SystemExit(f"No code: {server.query.get('error')}")

tokens = lumo.auth.exchange_code(
    server.query["code"][0], redirect_uri, client_id=client_id, client_secret=client_secret, code_verifier=verifier
)
print(f"approved: {text(tokens.get('authorization_details'))}")

# 3. The payments API reads the details from the access token.
payments_api(tokens["access_token"], "initiate", "INV-2048")
payments_api(tokens["access_token"], "initiate", "INV-9999")

# 4. A token request may ask for less. This token can only read the status.
less = [{**payment, "actions": ["status"]}]
narrowed = lumo.auth.refresh_token(
    tokens["refresh_token"], client_id=client_id, client_secret=client_secret, authorization_details=less
)
print(f"a token for less: {text(narrowed.get('authorization_details'))}")
payments_api(narrowed["access_token"], "initiate", "INV-2048")

# 5. It can never ask for more than the person approved.
try:
    more = [{**payment, "identifier": "INV-9999"}]
    lumo.auth.refresh_token(
        narrowed["refresh_token"], client_id=client_id, client_secret=client_secret, authorization_details=more
    )
    print("a token for another invoice: issued")
except LumoAuthApiError as error:
    print(f"a token for another invoice: {error.code}")
