"""Ask LumoAuth who is related to a document, and list everyone who can view it.

    python authorization/share-with-relationships/python/share.py
"""
from lumoauth import LumoAuth

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
lumo = LumoAuth()

document = "document:q4-report"

for subject, relation in (
    ("user:maya", "editor"),  # Maya is the owner. An owner is also an editor.
    ("user:noah", "viewer"),  # Noah is an editor. An editor is also a viewer.
    ("user:noah", "owner"),
    ("user:priya", "viewer"),  # Priya is a viewer of the folder of the document.
    ("user:priya", "editor"),
):
    allowed = lumo.zanzibar.check(document, relation, subject)
    print(f"{subject} {relation} of {document} -> {'allowed' if allowed else 'denied'}")


def subjects(node):
    """The answer of expand is a tree. Its leaves hold the subjects."""
    found = list(node.get("subjects") or [])
    for child in node.get("children") or []:
        found += subjects(child)
    return found


tree = lumo.zanzibar.expand(document, "viewer")
print(f"can view {document}: {', '.join(dict.fromkeys(subjects(tree)))}")
