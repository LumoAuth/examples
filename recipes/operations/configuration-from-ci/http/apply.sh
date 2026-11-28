#!/bin/sh
# Apply the files in config/ to an organization with curl and the Admin API.
# The script changes only what differs from the files, so a second run
# changes nothing.
#
#   sh operations/configuration-from-ci/http/apply.sh
#
# DRY_RUN=1 only reports what would change, and then exits with status 2 when
# something would change. A pipeline uses it to check that nothing is left.
# The script needs curl and jq.
set -eu

API="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/api/v1/admin"
CONFIG="${CONFIG_DIR:-$(dirname "$0")/../config}"
SECRETS="${SECRETS_DIR:-lumoauth-secrets}"
DRY_RUN="${DRY_RUN:-0}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
CREATED=0 UPDATED=0 UNCHANGED=0

# One request to the Admin API. Stops the script on an error status.
call() { # <method> <path> [json body]
  curl --silent --show-error --fail-with-body --request "$1" "$API$2" \
    --header "X-API-Key: $LUMOAUTH_API_KEY" \
    --header "Content-Type: application/json" \
    ${3:+--data "$3"}
}

# Every item of a list endpoint, page by page, as one JSON array.
list_all() { # <path>
  PAGE=1 ITEMS='[]'
  while :; do
    ANSWER=$(call GET "$1?page=$PAGE&limit=100")
    ITEMS=$(printf '%s\n%s' "$ITEMS" "$ANSWER" | jq -s '.[0] + .[1].data')
    [ "$(printf '%s\n' "$ANSWER" | jq '(.pagination // .meta).hasNextPage')" = true ] || break
    PAGE=$((PAGE + 1))
  done
  echo "$ITEMS"
}

# One line for each resource, and the totals at the end.
report() { # <resource> <created|updated|unchanged>
  case "$2" in
    created) CREATED=$((CREATED + 1)) ;;
    updated) UPDATED=$((UPDATED + 1)) ;;
    *) UNCHANGED=$((UNCHANGED + 1)) ;;
  esac
  if [ "$DRY_RUN" = 1 ] && [ "$2" != unchanged ]; then echo "$1: would be $2"; else echo "$1: $2"; fi
}

# A one-time secret from a create answer goes to a file, never to the log.
save_secret() { # <answer> <file name>
  SECRET=$(echo "$1" | jq -r '.data.secret // empty')
  [ -n "$SECRET" ] || return 0
  mkdir -p "$SECRETS"
  (umask 077 && printf '%s\n' "$SECRET" > "$SECRETS/$2")
  echo "  the secret is in $SECRETS/$2: move it to your secrets manager"
}

# Each loop reads its file on descriptor 3, so that no command in it can
# read the rest of the file from standard input.

# 1. Roles, found by their slug. The API takes the slug on create.
ROLES=$(list_all /roles)
jq -c '.[]' "$CONFIG/roles.json" > "$TMP/roles"
while IFS= read -r WANT <&3; do
  SLUG=$(printf '%s\n' "$WANT" | jq -r .slug)
  if [ -z "$(printf '%s\n' "$ROLES" | jq -r --arg s "$SLUG" '.[] | select(.slug == $s) | .id')" ]; then
    [ "$DRY_RUN" = 1 ] || call POST /roles "$WANT" > /dev/null
    report "role $SLUG" created
    continue
  fi
  HAVE=$(call GET "/roles/$SLUG" | jq -c '.data | {name, description, permissions: ([.permissions[].slug] | sort)}')
  if [ "$HAVE" = "$(printf '%s\n' "$WANT" | jq -c '{name, description, permissions: (.permissions | sort)}')" ]; then
    report "role $SLUG" unchanged
  else
    if [ "$DRY_RUN" != 1 ]; then
      # Name and description, then the full list of permissions.
      call PATCH "/roles/$SLUG" "$(printf '%s\n' "$WANT" | jq -c '{name, description}')" > /dev/null
      call PUT "/roles/$SLUG/permissions" "$(printf '%s\n' "$WANT" | jq -c '{permissions}')" > /dev/null
    fi
    report "role $SLUG" updated
  fi
done 3< "$TMP/roles"

# 2. Applications for a server, found by their name. LumoAuth gives each one
#    a client ID and a client secret.
APPS=$(list_all /clients)
jq -c '.[]' "$CONFIG/applications.json" > "$TMP/apps"
while IFS= read -r WANT <&3; do
  NAME=$(printf '%s\n' "$WANT" | jq -r .name)
  CLIENT_ID=$(printf '%s\n' "$APPS" | jq -r --arg n "$NAME" '[.[] | select(.name == $n)][0].clientId // empty')
  if [ -z "$CLIENT_ID" ]; then
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(call POST /clients "$WANT")
    fi
    report "application \"$NAME\"" created
    # The application is confidential, so LumoAuth returns its client secret once.
    [ "$DRY_RUN" = 1 ] || save_secret "$ANSWER" "$(printf '%s\n' "$ANSWER" | jq -r .data.clientId).secret"
    continue
  fi
  HAVE=$(call GET "/clients/$CLIENT_ID" | jq -c '.data.redirectUris | sort')
  if [ "$HAVE" = "$(printf '%s\n' "$WANT" | jq -c '.redirectUris | sort')" ]; then
    report "application \"$NAME\"" unchanged
  else
    [ "$DRY_RUN" = 1 ] || call PATCH "/clients/$CLIENT_ID" "$(printf '%s\n' "$WANT" | jq -c '{redirectUris}')" > /dev/null
    report "application \"$NAME\"" updated
  fi
done 3< "$TMP/apps"

# 3. Webhooks, found by their address.
HOOKS=$(list_all /webhooks)
jq -c '.[]' "$CONFIG/webhooks.json" > "$TMP/hooks"
while IFS= read -r WANT <&3; do
  URL=$(printf '%s\n' "$WANT" | jq -r .url)
  HAVE=$(printf '%s\n' "$HOOKS" | jq -c --arg u "$URL" '[.[] | select(.url == $u)][0] // empty')
  if [ -z "$HAVE" ]; then
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(call POST /webhooks "$WANT")
    fi
    report "webhook $URL" created
    [ "$DRY_RUN" = 1 ] || save_secret "$ANSWER" "webhook-$(printf '%s\n' "$ANSWER" | jq -r .data.id).secret"
    continue
  fi
  if [ "$(printf '%s\n' "$HAVE" | jq -c '.events | sort')" = "$(printf '%s\n' "$WANT" | jq -c '.events | sort')" ]; then
    report "webhook $URL" unchanged
  else
    # The same address, so this is no move, and the signing secret stays.
    [ "$DRY_RUN" = 1 ] || call PUT "/webhooks/$(printf '%s\n' "$HAVE" | jq -r .id)" "$WANT" > /dev/null
    report "webhook $URL" updated
  fi
done 3< "$TMP/hooks"

if [ "$DRY_RUN" != 1 ]; then
  echo "$CREATED created, $UPDATED updated, $UNCHANGED unchanged"
else
  echo "$CREATED to create, $UPDATED to update, $UNCHANGED unchanged"
  [ $((CREATED + UPDATED)) = 0 ] || exit 2
fi
