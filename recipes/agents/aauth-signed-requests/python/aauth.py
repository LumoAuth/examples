"""An agent gets an AAuth token for one API and signs a request with its own
key. The API, which AAuth calls the resource, verifies the token and the
signature. One program plays both parts, so that you can read the whole
exchange in one file.

    python agents/aauth-signed-requests/python/aauth.py
"""
import base64
import hashlib
import json
import os
import re
import time
import uuid

import jwt  # PyJWT: signs the agent token and checks the auth token
import requests
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat, load_pem_private_key

from lumoauth import AAuthClient

AGENT = os.environ.get("AAUTH_AGENT", "https://supplier-lookup.example.com")
RESOURCE = os.environ.get("AAUTH_RESOURCE", "https://suppliers.example.com")
KEY_ID = "key-1"
AGENT_KEY = os.environ["LUMOAUTH_AGENT_PRIVATE_KEY"]

# Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
agent = AAuthClient(AGENT, AGENT_KEY, kid=KEY_ID)
issuer = agent.get_issuer()


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def digest(body: bytes) -> str:
    return "sha-256=:" + base64.b64encode(hashlib.sha256(body).digest()).decode() + ":"


# The public key of the agent as a JWK, and its RFC 7638 thumbprint.
public = load_pem_private_key(AGENT_KEY.encode(), None).public_key()
agent_jwk = {"crv": "Ed25519", "kty": "OKP", "x": b64url(public.public_bytes(Encoding.Raw, PublicFormat.Raw))}
agent_thumbprint = b64url(hashlib.sha256(json.dumps(agent_jwk, separators=(",", ":")).encode()).digest())

# ----- The agent -----


# 1. The agent token says which key signs the requests of the agent. The
#    agent signs this JWT itself, with a key of its registered key set.
def agent_token() -> str:
    now = int(time.time())
    claims = {
        "iss": AGENT,
        "sub": f"{AGENT}/session/main",
        "aud": issuer,
        "iat": now,
        "exp": now + 300,
        "jti": str(uuid.uuid4()),
        "cnf": {"jwk": agent_jwk},
    }
    return jwt.encode(claims, AGENT_KEY, algorithm="EdDSA", headers={"typ": "agent+jwt", "kid": KEY_ID})


# ----- The resource -----

# The resource signs its requests to LumoAuth with its own key.
resource = AAuthClient(RESOURCE, os.environ["RESOURCE_PRIVATE_KEY"])
issuer_keys = jwt.PyJWKClient(f"{issuer}/aauth/jwks.json")


# 2. The resource asks LumoAuth for a resource token. The token names the
#    agent, the key of the agent and the scope that the resource allows.
def resource_token(agent_identifier: str, agent_key_thumbprint: str) -> str:
    url = f"{issuer}/aauth/resource/token"
    body = json.dumps({
        "resource": RESOURCE,
        "agent": agent_identifier,
        "agent_jkt": agent_key_thumbprint,
        "scope": "suppliers:read",
    }).encode()
    answer = requests.post(url, data=body, headers=resource.sign_request("POST", url, body=body), timeout=30)
    if not answer.ok:
        raise RuntimeError(f"The resource token was refused: {answer.status_code} {answer.text}")
    return answer.json()["resource_token"]


# 5. The resource verifies a request. It checks the auth token, the digest
#    of the body, and that the key of the token signed this request.
def verify_request(method: str, url: str, headers: dict, body: bytes) -> str:
    try:
        token = headers["Authorization"].removeprefix("Bearer ")
        if jwt.get_unverified_header(token).get("typ") != "auth+jwt":
            return "refused: this is not an auth token"
        key = issuer_keys.get_signing_key_from_jwt(token)
        claims = jwt.decode(token, key, algorithms=["RS256"], audience=RESOURCE, issuer=issuer)
    except jwt.PyJWTError as error:
        return f"refused: {error}"

    if headers["Content-Digest"] != digest(body):
        return "refused: the body does not match its digest"

    # The signature must cover the parts that matter, and it must be recent.
    listed, created, nonce = re.fullmatch(r'sig1=\(([^)]*)\);created=(\d+);nonce="([^"]+)"', headers["Signature-Input"]).groups()
    components = listed.replace('"', "").split(" ")
    for name in ("@method", "@authority", "@path", "content-digest", "authorization"):
        if name not in components:
            return f"refused: the signature does not cover {name}"
    if abs(time.time() - int(created)) > 60:
        return "refused: the signature is too old"

    # Rebuild the text that the agent signed, from the request as it arrived.
    parts = requests.utils.urlparse(url)
    values = {
        "@method": method,
        "@authority": parts.netloc,
        "@path": parts.path,
        "signature-key": headers.get("Signature-Key", ""),
        "content-digest": headers["Content-Digest"],
        "content-type": headers["Content-Type"],
        "authorization": headers["Authorization"],
    }
    lines = [f'"{name}": {values[name]}' for name in components]
    lines.append(f'"@signature-params": ({listed});created={created};nonce="{nonce}"')
    signature = base64.urlsafe_b64decode(headers["Signature"][len("sig1=:"):-1] + "==")
    key = Ed25519PublicKey.from_public_bytes(base64.urlsafe_b64decode(claims["cnf"]["jwk"]["x"] + "=="))
    try:
        key.verify(signature, "\n".join(lines).encode())
    except Exception:
        return "refused: the signature does not fit the key of the token"

    return f"accepted, agent {claims['agent']}, scope {claims['scope']}"


# ----- The exchange -----

# 3. The agent sends both tokens to LumoAuth in a signed request, and
#    receives an auth token for this resource. The token carries its key.
#    The scope of the auth token comes from the resource token.
authorization = agent.request_authorization(
    resource_token(AGENT, agent_thumbprint),
    "suppliers:read",
    agent_token=agent_token(),
)
if authorization.get("authorization_required"):
    raise SystemExit('A person must approve first. See "Before you start".')
print(f"auth token: {authorization['token_type']}, valid for {authorization['expires_in']} seconds")

# 4. The agent signs one request: the method, the address, the digest of the
#    body and the Authorization header.
url = f"{RESOURCE}/v1/suppliers/search"
body = json.dumps({"name": "Northwind Labs"}).encode()
bearer = f"Bearer {authorization['auth_token']}"
headers = {"Authorization": bearer, **agent.sign_request("POST", url, body=body, authorization=bearer)}
print("signed: " + re.search(r"\(([^)]*)\)", headers["Signature-Input"])[1].replace('"', ""))

print(f"request as signed: {verify_request('POST', url, headers, body)}")

# 6. Somebody changes the body on the way. The signature still covers the
#    old digest, so the resource refuses the request.
changed = body.replace(b"Northwind Labs", b"Northwind Labz")
print(f"request after a change: {verify_request('POST', url, headers, changed)}")
