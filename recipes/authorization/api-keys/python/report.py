"""Call the Admin API with a key that has one scope, and read the refusal for
a call outside that scope.

    python authorization/api-keys/python/report.py
"""
import os

import requests

admin = f"{os.environ['LUMOAUTH_URL']}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1/admin"


def get(what, path):
    # The key goes in the header X-API-Key, alone: no access token with it.
    response = requests.get(admin + path, headers={"X-API-Key": os.environ["REPORT_API_KEY"]}, timeout=30)
    body = response.json()
    if response.status_code == 200:
        print(f"{what} -> ok")
    elif response.status_code == 403 and body.get("details", {}).get("required_scopes"):
        # A refusal for a missing scope names the scope.
        print(f"{what} -> refused, missing scope: {', '.join(body['details']['required_scopes'])}")
    elif response.status_code == 401:
        print(f"{what} -> refused, the key is not valid")
    else:
        raise SystemExit(f"{what} answered {response.status_code}: {body}")


# The key has the scope admin:users:read.
get("list users", "/users?limit=1")
# Roles need admin:roles:read, which the key does not have.
get("list roles", "/roles?limit=1")
