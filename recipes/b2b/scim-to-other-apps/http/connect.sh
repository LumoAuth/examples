#!/bin/sh
# Connect a target application for outbound SCIM, with curl and jq: a preset,
# the address and the token of the target, and the changes to push.
#
#   sh b2b/scim-to-other-apps/http/connect.sh
set -eu

# The preset applies the habits of one vendor to every request. Slack needs
# no placeholder in its address. For another vendor, set the preset key and
# its address: see the table of presets in the docs.
TARGET_PRESET="${TARGET_PRESET:-slack}"
TARGET_URL="${TARGET_URL:-https://api.slack.com/scim/v2}"

# jq builds the body, so that a token with special characters stays intact.
body=$(jq -n --arg preset "$TARGET_PRESET" --arg url "$TARGET_URL" --arg token "$TARGET_TOKEN" '{
  outbound: {
    enabled: true,
    preset: $preset,
    endpoint_url: $url,
    auth_type: "bearer",
    bearer_token: $token,
    push_user_creates: true,
    push_user_updates: true,
    push_user_deletes: true,
    push_group_changes: true
  }
}')

# LumoAuth stores the token encrypted and never returns it.
curl --silent --show-error --request PATCH \
  "$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/settings/scim" \
  --header "X-API-Key: $LUMOAUTH_API_KEY" \
  --header "Content-Type: application/json" \
  --data "$body" \
  | jq -r 'if .data then .data.outbound else "refused: \(.message // .error)\n" | halt_error(1) end
      | "target: \(.preset) at \(.endpoint_url), enabled \(.enabled)",
        "push: creations \(.push_user_creates), updates \(.push_user_updates), deletions \(.push_user_deletes), groups \(.push_group_changes)"'
