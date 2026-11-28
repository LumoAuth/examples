#!/bin/sh
# Import the users of an Auth0 export with the lumo CLI: check the file,
# import two users, import the rest, then map the old IDs to the new ones.
#
#   sh accounts/migrate-from-auth0/cli/migrate.sh
#
# The script needs the lumo CLI and jq. The API key needs the scopes
# admin:users:read and admin:users:write.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# The export of the Auth0 users job, next to this folder: one JSON object
# for each line.
cd "$(dirname "$0")/.."
FILE=auth0-users.json

# One worker keeps the rows in the order of the file. The CLI prints the rows
# to stderr, and -o table leaves out the summary in JSON.
migrate() {
  lumo migrate auth0 --file "$FILE" --concurrent 1 -o table "$@" 2>&1
}

# 1. Check the file. A dry run sends nothing to LumoAuth.
migrate --dry-run

# 2. Import the first two users, and look at the result before the rest.
migrate --limit 2

# 3. Import every user. The two users of step 2 exist and are skipped.
migrate

# 4. Map each Auth0 user_id to the new LumoAuth ID, for the data that your
#    app keeps under the old ID. Block the users that Auth0 had blocked: the
#    import does not carry that flag over.
echo "Auth0 user_id -> LumoAuth ID"
jq -r 'select(.email != null) | [.user_id, .email, (.blocked // false)] | @tsv' "$FILE" |
  while IFS="$(printf '\t')" read -r auth0_id email blocked; do
    id=$(lumo users get "$email" -o json | jq -r .data.id)
    if [ "$blocked" = true ]; then
      lumo users block "$id" -o json > /dev/null
      echo "  $auth0_id -> $id  (blocked)"
    else
      echo "  $auth0_id -> $id"
    fi
  done
