#!/bin/sh
# Call the Admin API with a key that has one scope, and read the refusal for
# a call outside that scope, with the lumo CLI.
#
#   sh authorization/api-keys/cli/report.sh
set -eu

# The CLI reads its own three variables. With a key it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$REPORT_API_KEY"

get() {
  # In JSON mode an error is printed as JSON, with the status and the details.
  if answer=$(lumo api GET "$2" --query limit=1 --output json); then
    echo "$1 -> ok"
    return
  fi
  answer=$(printf '%s\n' "$answer" | tr -d ' \n')
  case "$answer" in
    # A refusal for a missing scope names the scope.
    *'"status":403'*) echo "$1 -> refused, missing scope: $(printf '%s\n' "$answer" | sed -n 's/.*"required_scopes":\["\([^"]*\)".*/\1/p')" ;;
    *'"status":401'*) echo "$1 -> refused, the key is not valid" ;;
    *) echo "$answer"; exit 1 ;;
  esac
}

# The key has the scope admin:users:read.
get "list users" /users
# Roles need admin:roles:read, which the key does not have.
get "list roles" /roles
