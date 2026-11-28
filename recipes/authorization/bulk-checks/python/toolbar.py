"""Ask about every button of a toolbar with one request, then ask two
compound questions.

    python authorization/bulk-checks/python/toolbar.py
"""
import os

from lumoauth import LumoAuth

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
lumo = LumoAuth()

# One permission for each button: view, edit, delete, share.
buttons = os.environ.get("PERMISSIONS", "documents.view,documents.edit,documents.delete,documents.share").split(",")
# The key asks about another person, so it names that person as the subject.
user_id = os.environ["EDITOR_USER_ID"]

# One request for the whole toolbar.
results = lumo.permissions.check_bulk(buttons, user_id=user_id)["results"]
for permission in buttons:
    print(f"{permission} -> {'show' if results[permission] else 'hide'}")

# "Any of" and "all of", each with one request.
edit_or_delete = [buttons[1], buttons[2]]
any_of = lumo.permissions.check_any(edit_or_delete, user_id=user_id)
all_of = lumo.permissions.check_all(edit_or_delete, user_id=user_id)
print(f"any of {', '.join(edit_or_delete)} -> {'allowed' if any_of else 'denied'}")
print(f"all of {', '.join(edit_or_delete)} -> {'allowed' if all_of else 'denied'}")
