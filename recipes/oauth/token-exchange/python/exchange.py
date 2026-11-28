"""Service A (Acme Orders) receives the token of a person who signed in, and
exchanges it for a narrower token for service B (the inventory API).
Service B verifies the new token: it names the same person.

    python oauth/token-exchange/python/exchange.py
"""
import base64
import hashlib
import os
import secrets
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

import requests
from lumoauth import LumoAuth, LumoAuthTokenError, verify_access_token

lumo = LumoAuth()  # reads LUMOAUTH_URL and LUMOAUTH_ORG_ID
issuer = lumo.issuer
redirect_uri = os.environ.get("REDIRECT_URI", "http://localhost:3000/callback")
client_id, client_secret = os.environ["CLIENT_ID"], os.environ["CLIENT_SECRET"]
inventory = "https://inventory.example.com"

# 1. The person signs in to Acme Orders with the authorization code flow.
verifier = secrets.token_urlsafe(32)
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
state = secrets.token_urlsafe(8)
url = lumo.auth.authorization_url(
    client_id=client_id, redirect_uri=redirect_uri, scope="openid profile inventory:read", state=state, code_challenge=challenge
)
print(f"Open this address in a browser and sign in:\n{url}\n", flush=True)


class Callback(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.query = parse_qs(urlparse(self.path).query)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"Signed in. You can close this tab.")

    def log_message(self, *args):
        pass


server = HTTPServer(("localhost", urlparse(redirect_uri).port), Callback)
server.handle_request()
if server.query.get("state") != [state] or "code" not in server.query:
    raise SystemExit(f"Unexpected callback: {server.query}")
tokens = lumo.auth.exchange_code(
    server.query["code"][0], redirect_uri, client_id=client_id, client_secret=client_secret, code_verifier=verifier
)
person_token = tokens["access_token"]
person = verify_access_token(person_token, issuer=issuer, resource=client_id)
print(f"Acme Orders: signed in, token for {' '.join(person.aud)}, scope {person.scope}")

# 2. Acme Orders exchanges the token. It names the API in `resource` and asks
#    for one scope only. The SDKs send an exchange without client
#    authentication, for agents; an application sends its secret, so this
#    request is a plain POST.
response = requests.post(
    f"{issuer}/oauth/token",
    auth=(client_id, client_secret),
    data={
        "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
        "subject_token": person_token,
        "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
        "resource": inventory,
        "scope": "inventory:read",
    },
)
if not response.ok:
    raise SystemExit(f"The exchange failed: {response.text}")
exchanged = response.json()
print(f"exchanged: {exchanged['issued_token_type']}")

# 3. The inventory API verifies the token with its own address as audience.
claims = verify_access_token(exchanged["access_token"], issuer=issuer, resource=inventory)
same = "yes" if claims.sub == person.sub else "no"
client = "Acme Orders" if claims.client_id == client_id else claims.client_id
print(f"inventory API: accepted, scope {claims.scope}, same person: {same}, client {client}")

# 4. The token of Acme Orders itself does not work at the inventory API.
try:
    verify_access_token(person_token, issuer=issuer, resource=inventory)
    print("inventory API with the token of Acme Orders: accepted")
except LumoAuthTokenError:
    print("inventory API with the token of Acme Orders: refused")
