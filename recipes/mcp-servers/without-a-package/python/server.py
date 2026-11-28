"""An MCP server with no LumoAuth package: FastAPI and the JWT library PyJWT.

It serves the metadata, answers with the 401 challenge, verifies each token
and checks the scope of each tool.

    python mcp-servers/without-a-package/python/server.py

It listens on http://localhost:3000/mcp, the resource URI of the registration.
"""

import os
from urllib.parse import urlsplit

import jwt
import requests
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev").rstrip("/")
ISSUER = f"{LUMOAUTH_URL}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"


def get_json(url: str) -> dict:
    response = requests.get(url, timeout=10)
    response.raise_for_status()
    return response.json()


# 1. LumoAuth publishes the metadata of the registration. This server serves
#    the same document at its own address, where MCP clients look for it.
METADATA = get_json(f"{ISSUER}/.well-known/oauth-protected-resource/mcp/{os.environ['LUMOAUTH_MCP_SERVER_ID']}")
RESOURCE = urlsplit(METADATA["resource"])
ORIGIN = f"{RESOURCE.scheme}://{RESOURCE.netloc}"
METADATA_PATH = f"/.well-known/oauth-protected-resource{RESOURCE.path}"
METADATA_URL = ORIGIN + METADATA_PATH

# The issuer's own metadata names the key set. Never build that path yourself.
_issuer = urlsplit(ISSUER)
SERVER = get_json(f"{_issuer.scheme}://{_issuer.netloc}/.well-known/oauth-authorization-server{_issuer.path}")
if SERVER["issuer"] != ISSUER:
    raise SystemExit(f"The metadata names the issuer {SERVER['issuer']}, not {ISSUER}.")
KEYS = jwt.PyJWKClient(SERVER["jwks_uri"])

INVOICES = [
    {"id": "INV-1001", "customer": "Northwind Labs", "amount": 1200},
    {"id": "INV-1002", "customer": "Acme", "amount": 300},
]
TOOLS = {
    "list_invoices": ("invoices:read", lambda args: ", ".join(f"{i['id']} {i['customer']} {i['amount']}" for i in INVOICES)),
    "refund": ("invoices:refund", lambda args: f"Refunded {args['invoice_id']}"),
}
SCHEMAS = {
    "list_invoices": {"type": "object", "properties": {}},
    "refund": {"type": "object", "properties": {"invoice_id": {"type": "string"}}, "required": ["invoice_id"]},
}


def covered(needed: str, granted: list[str]) -> bool:
    # Scopes compare exactly. LumoAuth adds one rule: a granted scope that
    # ends in ":*" covers the scopes under it.
    return any(g == needed or (g.endswith(":*") and g != ":*" and needed.startswith(g[:-1])) for g in granted)


def challenge(status: int, error: str | None = None, description: str | None = None, scope: str | None = None):
    """2. A request without a valid token gets 401, with the address of the metadata."""
    parts = [f'error="{error}"'] if error else []
    if description:
        parts.append(f'error_description="{description}"')
    parts.append(f'resource_metadata="{METADATA_URL}"')
    parts.append(f'scope="{scope or " ".join(METADATA["scopes_supported"])}"')
    return JSONResponse({"error": error or "invalid_request"}, status, headers={"WWW-Authenticate": "Bearer " + ", ".join(parts)})


def verify(token: str) -> dict:
    """3. The token check: signature from the key set, type, issuer, audience, expiry."""
    if jwt.get_unverified_header(token).get("typ") != "at+jwt":
        raise jwt.InvalidTokenError("not an access token")
    key = KEYS.get_signing_key_from_jwt(token)
    return jwt.decode(token, key, algorithms=["RS256", "ES256", "EdDSA"], audience=METADATA["resource"],
                      issuer=ISSUER, options={"require": ["exp", "iss", "aud", "sub"]})


app = FastAPI()


@app.get(METADATA_PATH)
def metadata():
    return METADATA


@app.post(RESOURCE.path)
async def mcp(request: Request):
    # A browser page of another site must not reach a server on your machine.
    origin = request.headers.get("origin")
    if origin and origin != ORIGIN:
        return JSONResponse({"error": "origin_not_allowed"}, 403)

    authorization = request.headers.get("authorization", "")
    if not authorization.lower().startswith("bearer "):
        return challenge(401)
    try:
        claims = verify(authorization[7:])
    except jwt.PyJWTError:
        return challenge(401, "invalid_token", "the token is not valid for this server")

    message = await request.json()
    if "id" not in message:
        return Response(status_code=202)

    def reply(result: dict):
        return {"jsonrpc": "2.0", "id": message["id"], "result": result}

    params = message.get("params") or {}
    if message["method"] == "initialize":
        return reply({
            "protocolVersion": params.get("protocolVersion"),
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "invoices", "version": "1.0.0"},
        })
    if message["method"] == "tools/list":
        return reply({"tools": [{"name": name, "inputSchema": SCHEMAS[name]} for name in TOOLS]})
    if message["method"] == "tools/call":
        if params.get("name") not in TOOLS:
            return {"jsonrpc": "2.0", "id": message["id"], "error": {"code": -32602, "message": "Unknown tool"}}
        scope, run = TOOLS[params["name"]]
        # 4. The scope of the tool. A valid token without it gets 403, which
        #    names the scope, so that the client can ask the person for it.
        if not covered(scope, claims.get("scope", "").split()):
            return challenge(403, "insufficient_scope", scope=scope)
        return reply({"content": [{"type": "text", "text": run(params.get("arguments") or {})}]})
    return {"jsonrpc": "2.0", "id": message["id"], "error": {"code": -32601, "message": "Method not found"}}


@app.get(RESOURCE.path)
def no_stream():
    return Response(status_code=405)


if __name__ == "__main__":
    uvicorn.run(app, host="localhost", port=int(os.environ.get("PORT", "3000")))
