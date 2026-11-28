#!/bin/sh
# Run a batch of permission checks with curl, and wait each time that
# LumoAuth answers 429 Too Many Requests.
#
#   sh operations/rate-limits/http/batch.sh
set -eu

CALLS="${CALLS:-20}"
MAX_ATTEMPTS=5
HEADERS=$(mktemp)
trap 'rm -f "$HEADERS"' EXIT

ANSWERED=0
WAITS=0
CALL=1
while [ "$CALL" -le "$CALLS" ]; do
  ATTEMPT=1
  while [ "$ATTEMPT" -le "$MAX_ATTEMPTS" ]; do
    # users.view is a built-in permission, so the batch needs no role.
    STATUS=$(curl --silent --show-error --output /dev/null --dump-header "$HEADERS" --write-out '%{http_code}' \
      "$LUMOAUTH_URL/api/v1/authz/check" \
      --header "X-API-Key: $LUMOAUTH_API_KEY" \
      --header "Content-Type: application/json" \
      --data "{\"permission\": \"users.view\", \"subject\": {\"type\": \"user\", \"id\": \"$USER_ID\"}}")
    if [ "$STATUS" = 200 ]; then
      ANSWERED=$((ANSWERED + 1))
      break
    fi
    # Any other status is not a reason to wait.
    if [ "$STATUS" != 429 ]; then
      echo "call $CALL: HTTP $STATUS" >&2
      exit 1
    fi
    if [ "$ATTEMPT" = "$MAX_ATTEMPTS" ]; then
      echo "call $CALL: still 429 after $MAX_ATTEMPTS attempts"
      break
    fi
    # Retry-After is the number of seconds that LumoAuth asks you to wait.
    # Without it, wait 1, 2, 4, 8 seconds. The random part stops many clients
    # from trying again at the same moment.
    HINT=$(tr -d '\r' < "$HEADERS" | awk 'tolower($1) == "retry-after:" { print $2 }')
    if [ -n "$HINT" ]; then
      TOLD="Retry-After $HINT s"
      BASE="$HINT"
    else
      TOLD="no Retry-After"
      BASE=$((1 << (ATTEMPT - 1)))
    fi
    WAIT=$(awk -v base="$BASE" 'BEGIN { srand(); printf "%.1f", base + rand() * 0.5 }')
    WAITS=$((WAITS + 1))
    echo "call $CALL: 429, $TOLD, waiting $WAIT s"
    sleep "$WAIT"
    ATTEMPT=$((ATTEMPT + 1))
  done
  CALL=$((CALL + 1))
done

echo "$ANSWERED of $CALLS calls answered, $WAITS waits"
[ "$ANSWERED" = "$CALLS" ]
