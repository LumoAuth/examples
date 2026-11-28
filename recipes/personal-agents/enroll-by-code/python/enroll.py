# Enroll an agent with a code: the agent creates its own key, a person
# approves the code in the portal, and the agent signs in with that key.
#
#   python personal-agents/enroll-by-code/python/enroll.py
#
# The program needs no API key and no administrator token.
import os
import time

import requests
from lumoauth import ClientAssertionSigner, LumoAuthAgent

base_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev")
org_id = os.environ["LUMOAUTH_ORG_ID"]
enrollments = f"{base_url}/orgs/{org_id}/api/v1/agents/enrollments"

# 1. The agent creates its key pair. Only the public key leaves the machine.
#    A real agent keeps signer.to_pem() in a file that only its user can
#    read; this program keeps it in memory.
signer = ClientAssertionSigner.generate("ES256")

# 2. Start the enrollment with the public key and the capabilities that the
#    agent asks for. The approval page decides the risk from each scope.
started = requests.post(enrollments, json={
    "name": "Report builder on maya-laptop",
    "host": "other",
    "host_label": "maya-laptop",
    "jwks": signer.jwks(),
    "capabilities": [
        {"scope": "files:read", "risk": "read", "label": "Read files", "checked": True},
        {"scope": "files:write", "risk": "write", "label": "Create and change files"},
    ],
})
enrollment = started.json()
if started.status_code != 201:
    raise SystemExit(f"start answered {started.status_code}: {enrollment}")

# 3. Show the person where to go, the code and the key fingerprint. The
#    enrollment code stays secret: only the poll uses it.
print(f"Open {enrollment['verification_uri_complete']}")
print(f"Check code {enrollment['user_code']} and key {enrollment['key_fingerprint']}, then approve.")

# 4. Poll until the person decides, as in the device authorization grant.
interval = enrollment["interval"]
while True:
    time.sleep(interval)
    answer = requests.post(f"{enrollments}/token", json={"enrollment_code": enrollment["enrollment_code"]})
    body = answer.json()
    if answer.status_code == 200:
        result = body
        break
    if body.get("error") == "slow_down":
        interval += 5
    elif body.get("error") != "authorization_pending":
        raise SystemExit(f"enrollment ended: {body.get('error')}")
print(f"approved: agent {result['agent_id']}, granted {', '.join(result['capabilities'])}")

# 5. Sign in as the new agent: a client assertion signed with its key
#    (private_key_jwt), and a DPoP proof, because the token is bound to a key.
agent = LumoAuthAgent(base_url=base_url, org_id=org_id, client_id=result["client_id"], private_key=signer, dpop=True)
if not agent.authenticate():
    raise SystemExit("sign-in failed")
print(f"signed in: token type {agent.token_type}, scopes {' '.join(agent.token_scopes)}")
