"""Ask LumoAuth whether a person holds a permission.

    python authorization/check-a-permission/python/check.py
"""
import os

from lumoauth import LumoAuth

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
lumo = LumoAuth()

permission = os.environ.get("PERMISSION", "documents.edit")

for who, user_id in (("editor", os.environ["EDITOR_USER_ID"]), ("reader", os.environ["READER_USER_ID"])):
    # The key asks about another person, so it names that person as the subject.
    allowed = lumo.permissions.check(permission, user_id=user_id)
    print(f"{who}: {permission} -> {'allowed' if allowed else 'denied'}")
