"""Read what the coding agents did: first the actions that a rule blocked,
then every event of the last days, for another system.

    python coding-agents/read-the-activity/python/export.py
"""
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

base = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev")
endpoint = f"{base}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1/admin/tether/events"
file = Path(os.environ.get("EXPORT_FILE", "coding-agent-events.ndjson"))
days = int(os.environ.get("DAYS", "7"))
start = (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat()


def events(**filters):
    """Every event that matches the filter, newest first, page by page."""
    cursor = None
    while True:
        response = requests.get(
            endpoint,
            headers={"X-API-Key": os.environ["LUMOAUTH_API_KEY"]},
            params={**filters, "limit": 100, "cursor": cursor},
        )
        answer = response.json()
        if not response.ok:
            # A key that is not valid gets error_description, every other refusal a message.
            raise SystemExit(answer.get("message") or answer.get("error_description"))
        yield from answer["data"]
        cursor = answer["next_cursor"]
        if cursor is None:
            return


# 1. Filter: the actions that a rule stopped.
print(f"blocked since {start}:")
for event in events(**{"from": start, "outcome": "blocked"}):
    # Without a sign-in on that account, LumoAuth knows only the name of the account.
    person = event["person"]
    who = person["email"] if person["proven"] else f"{person['os_user']} (not proven)"
    print(f"  {event['hostname']}, {who}: {event['summary']}, rule \"{event['rule']['name']}\"")

# 2. Export: one JSON object for each line. A computer that was offline sends
#    its older events later, so each run reads all the days again and keeps
#    the events that the file does not have. The ID of an event never changes.
known = {json.loads(line)["id"] for line in file.read_text(encoding="utf-8").splitlines()} if file.exists() else set()
found = list(events(**{"from": start}))
fresh = [event for event in found if event["id"] not in known]
with file.open("a", encoding="utf-8") as output:
    for event in reversed(fresh):  # oldest first, as a log is written
        output.write(json.dumps(event, ensure_ascii=False, separators=(",", ":")) + "\n")
print(f"read {len(found)} events, {len(fresh)} new in {file}")
