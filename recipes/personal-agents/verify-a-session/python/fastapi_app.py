# A FastAPI API that personal agents call. LumoAuth verifies the
# Poppy-Session header of each request before the route runs.
#
#   uvicorn --app-dir personal-agents/verify-a-session/python fastapi_app:app --port 3000
#
# PUBLIC_ORIGIN is the address that agents call, for example
# https://shop.example.com. The client reads LUMOAUTH_URL, LUMOAUTH_ORG_ID,
# LUMOAUTH_CLIENT_ID and LUMOAUTH_CLIENT_SECRET.
import os

from fastapi import Depends, FastAPI
from lumoauth import LumoAuth, PoppyVerification
from lumoauth.fastapi import LumoAuthPoppy

app = FastAPI()
lumo = LumoAuth()
# From configuration: the helper never reads the Host header.
poppy = LumoAuthPoppy(lumo, public_origin=os.environ.get("PUBLIC_ORIGIN", "http://localhost:3000"))
# A refused request never reaches a route: the agent receives the response
# that LumoAuth worded, unchanged.
poppy.install(app)


@app.get("/api/orders")
def orders(who: PoppyVerification = Depends(poppy.session("orders:read"))):
    return {
        "agent": who.client_id,
        "user": who.user_id,
        "session": who.session.id,
        "account": who.account.sub,
        "orders": [],
    }
