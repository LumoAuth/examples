# Create a user, change the name, block the user, and find the user in the
# list again, with the generated client lumoauth-api-client.
#
#   python accounts/users-with-the-admin-api/python/users.py
#
# The API key needs the scopes admin:users:read and admin:users:write.
import os

import lumoauth_api_client as lumo
import requests

base_url = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev")
org_id = os.environ["LUMOAUTH_ORG_ID"]
api_key = os.environ["LUMOAUTH_API_KEY"]

client = lumo.ApiClient(lumo.Configuration(host=base_url, api_key={"ApiKeyAuth": api_key}))
users = lumo.AdminUsersApi(client)

# create_user and patch_user of the generated client send no body, so these
# two calls use requests.
admin_users = f"{base_url}/orgs/{org_id}/api/v1/admin/users"
headers = {"X-API-Key": api_key}

email = "lena.hoffmann@example.com"

# 1. Create the user. Without a password, the person signs in with another
#    method or sets a password through a reset link.
answer = requests.post(
    admin_users,
    headers=headers,
    json={"email": email, "name": "Lena Hoffmann", "givenName": "Lena", "familyName": "Hoffmann"},
)
if answer.status_code == 409:
    # A user with this address exists, from an earlier run.
    found = users.list_users(org_id, search=email)
    user_id = next(u.id for u in found.data if u.email == email)
else:
    answer.raise_for_status()
    user_id = answer.json()["data"]["id"]
print(f"user: {email} ({user_id})")

# 2. Change the name. PATCH changes only the fields that you send.
answer = requests.patch(
    f"{admin_users}/{user_id}",
    headers=headers,
    json={"name": "Lena Hoffmann-Weber", "familyName": "Hoffmann-Weber"},
)
answer.raise_for_status()
print(f"updated: {answer.json()['data']['name']}")

# 3. Block the user. This ends the sessions of the user and revokes the
#    tokens that were issued to the user.
users.block_user(org_id, user_id)
print(f"blocked: {email}")

# 4. List the blocked users whose email, name or username contains
#    "hoffmann", page by page. The search is case-sensitive.
rows = []
page = 1
while True:
    answer = users.list_users(org_id, search="hoffmann", blocked=True, page=page, limit=25)
    rows.extend(answer.data)
    if not answer.pagination.has_next_page:
        break
    page += 1
print(f'blocked users matching "hoffmann": {len(rows)}')
for row in rows:
    print(f"  {row.email}  {row.name}")
