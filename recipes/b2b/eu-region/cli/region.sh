#!/bin/sh
# Point the lumo CLI at the EU region, and check the issuer, with jq.
#
#   sh b2b/eu-region/cli/region.sh
set -eu

# The CLI reads the address from LUMO_BASE_URL. A profile can keep it instead:
#   lumo profile create acme-eu --org acme-corp --base-url https://eu.app.lumoauth.dev --use
export LUMO_BASE_URL="${LUMOAUTH_URL:-https://eu.app.lumoauth.dev}"
export LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# `lumo doctor` reads the discovery document of the organization and makes one
# call to the Admin API. The issuer in the discovery document is the `iss` of
# every token of the organization.
lumo doctor -o json | jq -r '.checks[]
  | select(.name == "server" or .name == "discovery")
  | if .name == "server" then "server: \(.detail)" else "issuer: \(.detail | sub("^issuer "; ""))" end'
