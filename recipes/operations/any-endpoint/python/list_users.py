"""List users page by page with the generated client, which the SDK sets up
with your credentials. The hand-written SDK has no call for this list.

    python operations/any-endpoint/python/list_users.py

client.api needs the package lumoauth-api-client: pip install "lumoauth[api]".
"""
import os

from lumoauth import LumoAuth
from lumoauth_api_client import AdminUsersApi

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
lumo = LumoAuth()

# One class for each group of endpoints. lumo.api is the generated ApiClient,
# with the base URL and the API key already set.
users = AdminUsersApi(lumo.api)

search = os.environ.get("SEARCH", "@contractors.example.com")
total = 0
page = 1
while True:
    # The answer is a ListUsersResponse model, with typed fields.
    answer = users.list_users(
        org_id=os.environ["LUMOAUTH_ORG_ID"],
        search=search,
        sort_by="email",
        sort_dir="ASC",
        page=page,
        limit=2,
    )
    print(f"page {page} of {answer.pagination.total_pages}")
    for user in answer.data:
        print(f"  {user.email} ({user.name})")
    total += len(answer.data)
    if not answer.pagination.has_next_page:
        break
    page += 1

print(f"{total} users")
