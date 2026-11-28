"""A workload exchanges the token of its platform for a LumoAuth token of the
agent. In a pod, the manifest sets the variables and mounts the token file.

    python agents/kubernetes-and-cloud-workloads/python/agent.py
"""
import os
from pathlib import Path

import requests

agent_id = os.environ["AGENT_ID"]
api = f"{os.environ['LUMOAUTH_URL']}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1"

# 1. Read the token of the platform. On Kubernetes it is a file that the
#    kubelet renews. On another platform, only this step changes.
token_file = os.environ.get("WORKLOAD_TOKEN_FILE", "/var/run/secrets/lumoauth/token")
platform_token = Path(token_file).read_text().strip()

# 2. Send it to the attestation endpoint of the agent. LumoAuth checks the
#    signature of the cluster, the audience, the namespace and the service account.
#    The SDK has no call for this endpoint, so this is a plain request.
answer = requests.post(f"{api}/agents/{agent_id}/attest", json={"attestation_token": platform_token})
token = answer.json()
if not answer.ok:
    # The answer never says which check failed. The audit log of the organization does.
    raise SystemExit(f"refused: {token['error']}")
print(f"workload: {token['identity']['subject']}")
print(f"token: {token['token_type']}, valid for {token['expires_in']} seconds")
print(f"scope: {token['scope']}")

# 3. Use the token like the token of any other agent.
me = requests.get(f"{api}/agents/me", headers={"Authorization": f"Bearer {token['access_token']}"})
identity = me.json()["identity"]
print(f"agent: {identity['agent_id']} ({identity['status']})")
