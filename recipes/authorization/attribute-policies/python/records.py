"""Set attributes on a person and on three records, then ask LumoAuth which
records the person may read.

    python authorization/attribute-policies/python/records.py
"""
import os

from lumoauth import LumoAuth

# These calls take the access token of a signed-in person, not an API key.
lumo = LumoAuth(token_provider=lambda: os.environ["USER_ACCESS_TOKEN"])

department = os.environ.get("DEPARTMENT", "cardiology")

# The policies read stored values. An administrator sets them.
me = lumo.abac.get_my_attributes()
lumo.abac.set_user_attribute(me["user_id"], "department", department)
lumo.abac.set_resource_attribute("record", "rec-1001", "record_department", "cardiology")
lumo.abac.set_resource_attribute("record", "rec-2001", "record_department", "oncology")
lumo.abac.set_resource_attribute("record", "rec-1002", "record_department", "cardiology")
lumo.abac.set_resource_attribute("record", "rec-1002", "legal_hold", True)
print(f"department of the caller: {department}")

records = ["rec-1001", "rec-2001", "rec-1002"]

# The request names the resource and the action. The answer is about the caller.
for resource_id in records:
    decision = lumo.abac.check("record", "read", resource_id=resource_id)
    print(f"read {resource_id} -> {'allowed' if decision['allowed'] else 'denied'} ({decision['reason']})")

# One request for the three records.
bulk = lumo.abac.check_bulk([{"resource_type": "record", "resource_id": r, "action": "read"} for r in records])
print("bulk: " + ", ".join(f"{r['resourceId']} {'allowed' if r['allowed'] else 'denied'}" for r in bulk["results"]))
