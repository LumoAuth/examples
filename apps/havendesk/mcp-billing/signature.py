"""Checks Haven's HTTP message signature (RFC 9421, AAuth profile).

A bearer token works for anyone who holds it. The billing server therefore also
wants every tool call to be signed with Haven's Ed25519 key. It holds only the
public key, which `npm run seed` writes to keys/haven-aauth.pub.json.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

# What the signature must cover, in this order.
COVERED = (
    "@method",
    "@authority",
    "@path",
    "signature-key",
    "content-digest",
    "content-type",
    "authorization",
)
PARAMS = "(" + " ".join(f'"{name}"' for name in COVERED) + ")"
SIGNATURE_INPUT = re.compile(
    r"sig1=(?P<params>" + re.escape(PARAMS) + r';created=(?P<created>\d{1,12});nonce="(?P<nonce>[\w-]{16,128})")'
)
SIGNATURE = re.compile(r"sig1=:(?P<value>[\w-]+)=*:")
MAX_AGE_SECONDS = 60
MAX_BODY_BYTES = 1_000_000


def load_public_key(path: Path) -> Ed25519PublicKey:
    """Read the first key of a JWK set."""
    if not path.exists():
        raise RuntimeError(f"Haven's public key is missing ({path}). Run `npm run seed` first.")
    jwk = json.loads(path.read_text(encoding="utf-8"))["keys"][0]
    return Ed25519PublicKey.from_public_bytes(_decode(jwk["x"]))


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


class SignatureVerifier:
    def __init__(self, public_key: Ed25519PublicKey) -> None:
        self._key = public_key
        self._nonces: dict[str, float] = {}

    def problem(self, method: str, path: str, headers: dict[str, str], body: bytes) -> str | None:
        """Return why the signature is not acceptable, or None when it is."""
        signature_input = SIGNATURE_INPUT.fullmatch(headers.get("signature-input", ""))
        signature = SIGNATURE.fullmatch(headers.get("signature", ""))
        if signature_input is None or signature is None:
            return "the request is not signed"

        now = time.time()
        if abs(now - int(signature_input["created"])) > MAX_AGE_SECONDS:
            return "the signature is too old"

        digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
        if not hmac.compare_digest(headers.get("content-digest", ""), f"sha-256=:{digest}:"):
            return "the body does not match its digest"

        values = {
            **{name: headers.get(name, "") for name in COVERED},
            "@method": method,
            "@authority": headers.get("host", ""),
            "@path": path,
        }
        base = "\n".join(
            [f'"{name}": {values[name]}' for name in COVERED]
            + [f'"@signature-params": {signature_input["params"]}']
        )
        try:
            self._key.verify(_decode(signature["value"]), base.encode())
        except (InvalidSignature, ValueError):
            return "the signature is not from Haven"

        # A valid signature counts once.
        self._nonces = {nonce: until for nonce, until in self._nonces.items() if until > now}
        if signature_input["nonce"] in self._nonces:
            return "the signature was used before"
        self._nonces[signature_input["nonce"]] = now + 2 * MAX_AGE_SECONDS
        return None


class RequireHavenSignature:
    """ASGI middleware: refuse every MCP message that Haven did not sign."""

    def __init__(self, app, verifier: SignatureVerifier) -> None:
        self.app = app
        self.verifier = verifier

    async def __call__(self, scope, receive, send) -> None:
        # Only a POST with an access token can run a tool. Other requests go on to the
        # OAuth layer, which answers them with its challenge or metadata.
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        if scope["type"] != "http" or scope["method"] != "POST" or "authorization" not in headers:
            await self.app(scope, receive, send)
            return

        body = b""
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > MAX_BODY_BYTES:
                await self._refuse(send, 413, "the request is too large")
                return

        problem = self.verifier.problem(scope["method"], scope["path"], headers, body)
        if problem:
            await self._refuse(send, 401, problem)
            return

        sent = False

        async def replay():
            nonlocal sent
            if sent:
                return await receive()
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)

    @staticmethod
    async def _refuse(send, status: int, problem: str) -> None:
        payload = json.dumps({"error": "invalid_signature", "error_description": problem}).encode()
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(payload)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": payload})
