# A receiver for security events from LumoAuth, with FastAPI.
#
#   python agents/security-events/python/receiver.py
import hmac
import os

import jwt
import uvicorn
from fastapi import FastAPI, Header, Request, Response
from fastapi.responses import JSONResponse

SESSION_REVOKED = "https://schemas.openid.net/secevent/caep/event-type/session-revoked"
VERIFICATION = "https://schemas.openid.net/secevent/ssf/event-type/verification"

# LumoAuth signs each event with the signing key of your organization.
issuer = f"{os.environ.get('LUMOAUTH_URL', 'https://app.lumoauth.dev')}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"
keys = jwt.PyJWKClient(f"{issuer}/.well-known/jwks.json")
expected_authorization = f"Bearer {os.environ['SSF_BEARER_TOKEN']}"

# What this service keeps for each caller. The key is the `sub` of the
# caller's access token: agent_<agent ID> for an agent.
sessions: dict[str, dict] = {}
# The IDs of the events that arrived. LumoAuth sends an event again with the same `jti`.
seen: set[str] = set()

app = FastAPI()


@app.post("/security-events")
async def receive(request: Request, authorization: str = Header(default="")):
    if not hmac.compare_digest(authorization.encode(), expected_authorization.encode()):
        return Response(status_code=401)

    token = (await request.body()).decode()
    try:
        # The `typ` check refuses an access token that somebody sends as an event.
        if jwt.get_unverified_header(token).get("typ") != "secevent+jwt":
            raise jwt.InvalidTokenError("The token is not a security event token.")
        event = jwt.decode(
            token,
            keys.get_signing_key_from_jwt(token).key,
            algorithms=["RS256"],
            issuer=issuer,
            audience=os.environ["SSF_AUDIENCE"],
        )
    except jwt.PyJWTError as error:
        return JSONResponse({"err": "invalid_request", "description": str(error)}, status_code=400)

    if event["jti"] not in seen:
        seen.add(event["jti"])
        for event_type, details in event["events"].items():
            if event_type == SESSION_REVOKED:
                # For an agent, sub_id is {"format": "iss_sub", "iss": …, "sub": …}.
                subject = event["sub_id"].get("sub") or event["sub_id"].get("id")
                sessions.pop(subject, None)
                print(f"session-revoked: dropped everything for {subject}", flush=True)
            elif event_type == VERIFICATION:
                print(f"verification: state {details.get('state')}", flush=True)

    # 202 says that the event is stored. LumoAuth sends it again after any other answer.
    return Response(status_code=202)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "3000"))
    print(f"Waiting for security events on http://localhost:{port}/security-events", flush=True)
    uvicorn.run(app, port=port, log_level="warning")
