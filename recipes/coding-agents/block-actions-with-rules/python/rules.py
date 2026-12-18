"""Put the rules of rules.json at the top of the list of your organization.
Rules that other people made stay in the list, below them.

    python coding-agents/block-actions-with-rules/python/rules.py
"""
import json
import os
from pathlib import Path

import requests

base = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev")
endpoint = f"{base}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1/admin/tether/rules"
headers = {"X-API-Key": os.environ["LUMOAUTH_API_KEY"]}
wanted = json.loads((Path(__file__).parent.parent / "rules.json").read_text())
names = {rule["name"] for rule in wanted}

for attempt in range(5):
    # 1. Read the list. A rule that is not in the request is deleted, so the
    #    program always starts from the list that is stored.
    read = requests.get(endpoint, headers=headers)
    if not read.ok:
        # A key that is not valid gets error_description, every other refusal a message.
        raise SystemExit(read.json().get("message") or read.json().get("error_description"))
    stored = read.json()["data"]

    # 2. Keep the ID of a rule that is there already. The audit log refers to it.
    ids = {rule["name"]: rule["id"] for rule in stored["list"]}
    ours = [{**rule, "id": ids.get(rule["name"])} for rule in wanted]
    others = [rule for rule in stored["list"] if rule["name"] not in names]

    # 3. Send the version that you read. When somebody changed the rules in the
    #    meantime, LumoAuth answers 409 and stores nothing.
    write = requests.put(endpoint, headers=headers, json={"version": stored["version"], "list": ours + others})
    if write.status_code != 409:
        break

answer = write.json()
if not write.ok:
    raise SystemExit(answer.get("message") or answer.get("error_description"))
print(f"rules: {len(answer['data']['list'])}")
for rule in answer["data"]["list"]:
    print(f"  {rule['effect']}: {rule['name']}")
