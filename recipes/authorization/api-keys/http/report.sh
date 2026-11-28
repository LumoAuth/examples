#!/bin/sh
# Call the Admin API with a key that has one scope, and read the refusal for
# a call outside that scope, with curl.
#
#   sh authorization/api-keys/http/report.sh
set -eu

ADMIN="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin"

get() {
  # The key goes in the header X-API-Key, alone: no access token with it.
  # The last line of the answer is the HTTP status.
  answer=$(curl --silent --show-error --write-out '\n%{http_code}' "$ADMIN$2" --header "X-API-Key: $REPORT_API_KEY")
  case "$(printf '%s\n' "$answer" | tail -n 1)" in
    200) echo "$1 -> ok" ;;
    # A refusal for a missing scope names the scope.
    403) echo "$1 -> refused, missing scope: $(printf '%s\n' "$answer" | sed -n 's/.*"required_scopes":\["\([^"]*\)".*/\1/p')" ;;
    401) echo "$1 -> refused, the key is not valid" ;;
    *) echo "$answer"; exit 1 ;;
  esac
}

# The key has the scope admin:users:read.
get "list users" "/users?limit=1"
# Roles need admin:roles:read, which the key does not have.
get "list roles" "/roles?limit=1"
