"""Sign in from a command-line tool with the device flow. The tool shows a
code, the person approves it in a browser on any device, and the tool
receives the tokens.

    python sign-in/device-flow/python/device.py
"""
import json
import os
import sys
import time

import requests
from lumoauth import LumoAuth

api = f"{os.environ['LUMOAUTH_URL']}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"
client_id = os.environ["LUMOAUTH_CLIENT_ID"]
token_file = os.environ.get("TOKEN_FILE", "device-tokens.json")

# 1. Ask for a device code and show the person where to approve it. The SDK
#    has no call for the device grant, so the first two requests are plain HTTP.
answer = requests.post(f"{api}/oauth/device_authorization", data={"client_id": client_id, "scope": "openid profile email"})
device = answer.json()
if not answer.ok:
    sys.exit(f"device_authorization: {device['error']}")
print(f"Open {device['verification_uri']} and enter the code {device['user_code']}")
print(f"Or open {device['verification_uri_complete']}")

# 2. Ask the token endpoint until the person has decided. LumoAuth answers
#    authorization_pending until then, and slow_down when the tool asks too often.
interval = device.get("interval", 5)
print(f"Waiting for approval. The code expires in {device['expires_in']} seconds.")
tokens = None
while tokens is None:
    time.sleep(interval)
    answer = requests.post(f"{api}/oauth/token", data={
        "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
        "device_code": device["device_code"],
        "client_id": client_id,
    })
    body = answer.json()
    if answer.ok:
        tokens = body
    elif body["error"] == "slow_down":
        interval += 5
        print(f"slow_down: asking every {interval} seconds now")
    elif body["error"] != "authorization_pending":
        # access_denied: the person chose Deny. expired_token: nobody decided in time.
        print(f"Sign-in ended: {body['error']}")
        sys.exit(1)


def save(values):
    """Keeps the tokens in a file that only this user can read."""
    with open(os.open(token_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as file:
        json.dump(values, file)


# 3. Keep the tokens.
save(tokens)
print(f"Approved. The access token expires in {tokens['expires_in']} seconds. Tokens saved in {token_file}")

# 4. The SDK reads the profile, and gets a new access token with the
#    refresh token when the old one expires. It needs no API key for this.
lumo = LumoAuth()
user = lumo.auth.userinfo(tokens["access_token"])
print(f"Signed in as {user['email']}")

refreshed = lumo.auth.refresh_token(tokens["refresh_token"], client_id=client_id)
save(refreshed)
changed = "yes" if refreshed["refresh_token"] != tokens["refresh_token"] else "no"
print(f"Refreshed. New access token for {refreshed['expires_in']} seconds, new refresh token: {changed}")
