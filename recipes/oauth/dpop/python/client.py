"""Starts the Ledger API, gets a token that is bound to a key, and calls the
API with it. Then it plays a thief: a copied request and a stolen token.

    python oauth/dpop/python/client.py
"""
import os
import threading
from http.server import ThreadingHTTPServer

import jwt
import requests
from lumoauth import DpopProofSigner, LumoAuth
from lumoauth.dpop import wants_new_nonce

from api import LedgerApi

port = int(os.environ.get("PORT", "4000"))
server = ThreadingHTTPServer(("localhost", port), LedgerApi)
threading.Thread(target=server.serve_forever, daemon=True).start()
ledger = f"http://localhost:{port}/balance"
token_url = f"{LumoAuth().issuer}/oauth/token"

# 1. The client makes a key pair. The private key never leaves the client.
signer = DpopProofSigner()


def send(method, url, token=None, **options):
    """Sends a request with a new proof, and once more when the server asks for a nonce."""
    for attempt in (1, 2):
        response = requests.request(method, url, headers=signer.headers(method, url, token), **options)
        signer.observe_response(url, response.headers)
        body = response.json() if response.content else None
        if attempt == 2 or not wants_new_nonce(response.status_code, response.headers, body):
            return response, attempt


# 2. The token request carries a proof. The SDK call for client credentials
#    has no `resource`, so the request is a plain POST with the SDK's proof.
response, _ = send(
    "POST",
    token_url,
    data={
        "grant_type": "client_credentials",
        "client_id": os.environ["CLIENT_ID"],
        "client_secret": os.environ["CLIENT_SECRET"],
        "scope": "ledger:read",
        "resource": "https://ledger.example.com",
    },
)
response.raise_for_status()
token = response.json()["access_token"]
# The token names the key by its thumbprint, in the claim cnf.jkt.
bound = jwt.decode(token, options={"verify_signature": False}).get("cnf", {}).get("jkt") == signer.thumbprint
print(f"token: {response.json()['token_type']}, bound to this key: {'yes' if bound else 'no'}")

# 3. Each call carries a new proof with the hash of the token. The API asks
#    for a nonce first, and send() tries again with it.
balance, requests_sent = send("GET", ledger, token)
print(f"API: {balance.status_code} after {requests_sent} requests, the first one got use_dpop_nonce")

# 4. A proof works once: whoever copies the request cannot send it again.
copied = signer.headers("GET", ledger, token)
first = requests.get(ledger, headers=copied)
again = requests.get(ledger, headers=copied)
print(f"the same request twice: {first.status_code}, then {again.status_code} {again.json()['error']}")

# 5. A stolen token is of no use without the private key.
thief = DpopProofSigner()
stolen = requests.get(ledger, headers=thief.headers("GET", ledger, token, nonce=signer.nonce_for(ledger)))
print(f"the token with a proof of another key: {stolen.status_code} {stolen.json()['error']}")
bearer = requests.get(ledger, headers={"Authorization": f"Bearer {token}"})
print(f"the token without a proof: {bearer.status_code} {bearer.json()['error']}")

server.shutdown()
