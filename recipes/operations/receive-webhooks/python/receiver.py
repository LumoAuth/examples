"""Receive webhooks from LumoAuth in FastAPI: verify the signature, answer at
once, and ignore a repeat.

    python operations/receive-webhooks/python/receiver.py
"""
import hashlib
import hmac
import json
import os
import sys
import time

import uvicorn
from fastapi import BackgroundTasks, FastAPI, Request
from fastapi.responses import JSONResponse

secret = os.environ.get("LUMOAUTH_WEBHOOK_SECRET", "")
# `lumo tunnel` prints a new signing secret each time it opens. Set
# ALLOW_UNSIGNED=1 only with an older CLI that forwards unsigned events, never
# on a deployed receiver.
allow_unsigned = os.environ.get("ALLOW_UNSIGNED") == "1"
port = int(os.environ.get("PORT", "3000"))

if not secret and not allow_unsigned:
    sys.exit("Set LUMOAUTH_WEBHOOK_SECRET, or ALLOW_UNSIGNED=1 for lumo tunnel.")

# The clocks of two servers differ a little. Five minutes is a common limit.
MAX_AGE_SECONDS = 300

# The delivery IDs that were handled. A real app keeps them in a store that
# all its instances share, and removes them after a few days.
seen: set[str] = set()


def verify(header: str | None, raw_body: bytes) -> str | None:
    """Checks one signature header. Returns the delivery ID, or None."""
    if not header or not secret:
        return None
    # The header is "kid=...,t=<unix time>,id=<delivery ID>,v1=<hex HMAC>".
    fields = dict(field.split("=", 1) for field in header.split(",") if "=" in field)
    t, delivery_id, given = fields.get("t"), fields.get("id"), fields.get("v1")
    if not t or not delivery_id or not given or not t.isdigit():
        return None
    if abs(time.time() - int(t)) > MAX_AGE_SECONDS:
        return None

    # LumoAuth signs the time, the delivery ID and the body exactly as it was sent.
    signed = f"{t}.{delivery_id}.".encode() + raw_body
    expected = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    return delivery_id if hmac.compare_digest(given, expected) else None


def handle(event: str, body: dict) -> None:
    """The work of your app. It runs after the answer."""
    # A delivery from LumoAuth wraps the event: { event, timestamp, tenant, data }.
    # The tunnel sends the inner object only.
    data = body.get("data", body)
    if event == "user.created":
        print(f"  new user: {data.get('target_id')}", flush=True)


app = FastAPI()


@app.post("/webhooks")
async def webhooks(request: Request, tasks: BackgroundTasks):
    # request.body() gives the bytes of the body. A signature over parsed
    # JSON that was written out again would not match.
    raw_body = await request.body()
    headers = request.headers

    if headers.get("X-LumoAuth-Signature"):
        # For 24 hours after a rotation, the second header holds a signature
        # that was made with the secret from before the rotation.
        delivery_id = verify(headers.get("X-LumoAuth-Signature"), raw_body) or verify(
            headers.get("X-LumoAuth-Signature-Previous"), raw_body
        )
        if not delivery_id:
            print("rejected: the signature does not match", flush=True)
            return JSONResponse({"error": "invalid_signature"}, status_code=401)
    elif allow_unsigned:
        delivery_id = headers.get("X-LumoAuth-Delivery", "")
    else:
        print("rejected: no signature", flush=True)
        return JSONResponse({"error": "missing_signature"}, status_code=401)

    event = headers.get("X-LumoAuth-Event", "")
    if delivery_id in seen:
        # A repeat is answered with 200 too, so that LumoAuth stops sending it.
        print(f"{event} {delivery_id} repeat, ignored", flush=True)
        return {"received": True}
    seen.add(delivery_id)

    # Answer first: LumoAuth waits 5 seconds, then counts the delivery as
    # failed. FastAPI runs a background task after it has sent the answer.
    print(f"{event} {delivery_id} accepted", flush=True)
    tasks.add_task(handle, event, json.loads(raw_body))
    return {"received": True}


if __name__ == "__main__":
    print(f"listening on http://localhost:{port}/webhooks", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
