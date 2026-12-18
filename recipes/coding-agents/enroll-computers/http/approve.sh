#!/bin/sh
# Approve the new computers that are in your inventory, with curl. Every other
# computer keeps waiting, and its records stay on it.
#
#   sh coding-agents/enroll-computers/http/approve.sh
#
# The script needs curl and jq.
set -eu

TETHER="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin/tether"
# One call to the API. On a refusal, it prints the reason and stops. A key that
# is not valid gets error_description, every other refusal a message.
call() {
  ANSWER=$(curl --silent --show-error --fail-with-body --header "X-API-Key: $LUMOAUTH_API_KEY" "$@") ||
    { printf '%s' "$ANSWER" | jq -r '.message // .error_description' >&2; exit 1; }
  printf '%s' "$ANSWER"
}

# One page holds 100 computers. With more, run the script again.
WAITING=$(call "$TETHER/devices?status=pending&limit=100")
printf '%s' "$WAITING" | jq -r '"\(.data | length) waiting for approval"'

printf '%s' "$WAITING" | jq -r '.data[] | [.id, .hostname, .os] | @tsv' | while IFS="$(printf '\t')" read -r ID HOST OS; do
  # A real inventory has the serial number too. Compare that one when you have it.
  case ",$INVENTORY," in
    *",$HOST,"*)
      call --request POST "$TETHER/devices/$ID/approve" |
        jq -r '.data | "\(.hostname) (\(.os)): \(.status), connected tools: \([.tools[] | select(.state == "connected") | .tool] | join(", "))"'
      ;;
    *) echo "$HOST ($OS): not in the inventory, still waits" ;;
  esac
done
