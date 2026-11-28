#!/bin/sh
# Play the identity provider: create a user and a group through SCIM, then
# deactivate the user, with curl and jq.
#
#   sh b2b/scim-from-an-identity-provider/http/provision.sh
set -eu

SCIM="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/scim2.0"
USER_NAME="${USER_NAME:-maya.chen@northwind.example.com}"
GROUP_NAME="${GROUP_NAME:-Support}"

scim() {
  curl --silent --show-error --globoff --request "$1" "$SCIM$2" \
    --header "Authorization: Bearer $SCIM_TOKEN" \
    --header "Content-Type: application/scim+json" \
    --header "Accept: application/scim+json" \
    ${3:+--data "$3"}
}

# The discovery documents need no token. An identity provider reads them first.
curl --silent --show-error "$SCIM/ServiceProviderConfig" \
  | jq -r '"discovery: patch \(.patch.supported), filter \(.filter.supported), bulk up to \(.bulk.maxOperations) operations"'

# An identity provider searches before it creates, so a second run finds the
# user of the first run. %20 is a space and %22 is a quotation mark.
USER_ID=$(scim GET "/Users?filter=userName%20eq%20%22$USER_NAME%22" | jq -r '.Resources[0].id // empty')
if [ -z "$USER_ID" ]; then
  USER_ID=$(scim POST /Users "{
    \"schemas\": [\"urn:ietf:params:scim:schemas:core:2.0:User\"],
    \"userName\": \"$USER_NAME\",
    \"externalId\": \"00u-maya\",
    \"name\": {\"givenName\": \"Maya\", \"familyName\": \"Chen\"},
    \"displayName\": \"Maya Chen\",
    \"emails\": [{\"value\": \"$USER_NAME\", \"primary\": true}],
    \"active\": true
  }" | jq -r .id)
fi
echo "user: $USER_NAME ($USER_ID)"

# A SCIM group is a role of the organization. A member of the group holds the role.
GROUP_ID=$(scim GET "/Groups?filter=displayName%20eq%20%22$GROUP_NAME%22" | jq -r '.Resources[0].id // empty')
if [ -z "$GROUP_ID" ]; then
  GROUP_ID=$(scim POST /Groups "{
    \"schemas\": [\"urn:ietf:params:scim:schemas:core:2.0:Group\"],
    \"displayName\": \"$GROUP_NAME\"
  }" | jq -r .id)
fi
scim PATCH "/Groups/$GROUP_ID" "{
  \"schemas\": [\"urn:ietf:params:scim:api:messages:2.0:PatchOp\"],
  \"Operations\": [{\"op\": \"add\", \"path\": \"members\", \"value\": [{\"value\": \"$USER_ID\"}]}]
}" > /dev/null
scim GET "/Groups/$GROUP_ID" | jq -r '"group: \(.displayName) (\(.id)), members: \([.members[]?.display] | join(", "))"'
scim GET "/Users/$USER_ID" | jq -r '"roles of \(.userName): \([.roles[]?.value] | join(", "))"'

# The person leaves the company. The identity provider sets `active` to false:
# LumoAuth blocks sign-in and ends the sessions and tokens of the person.
active() {
  scim PATCH "/Users/$USER_ID" "{
    \"schemas\": [\"urn:ietf:params:scim:api:messages:2.0:PatchOp\"],
    \"Operations\": [{\"op\": \"replace\", \"path\": \"active\", \"value\": $1}]
  }" | jq -r '"\(.userName): active \(.active)"'
}
active false

# The person comes back. SCIM lifts the block, because SCIM set it.
active true
