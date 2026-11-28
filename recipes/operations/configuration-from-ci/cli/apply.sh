#!/bin/sh
# Apply the files in config/ to an organization with the lumo CLI. The script
# changes only what differs from the files, so a second run changes nothing.
#
#   sh operations/configuration-from-ci/cli/apply.sh
#
# DRY_RUN=1 only reports what would change, and then exits with status 2 when
# something would change. A pipeline uses it to check that nothing is left.
# The script needs the lumo CLI and jq.
set -eu

# The CLI has its own names for the three values of the recipes. For a
# sandbox organization, set LUMO_ORG to its slug: the CLI then uses the API
# key that `lumo dev start` saved for it.
export LUMO_BASE_URL="${LUMO_BASE_URL:-$LUMOAUTH_URL}"
export LUMO_ORG="${LUMO_ORG:-$LUMOAUTH_ORG_ID}"
export LUMO_API_KEY="${LUMO_API_KEY:-$LUMOAUTH_API_KEY}"

CONFIG="${CONFIG_DIR:-$(dirname "$0")/../config}"
SECRETS="${SECRETS_DIR:-lumoauth-secrets}"
DRY_RUN="${DRY_RUN:-0}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
CREATED=0 UPDATED=0 UNCHANGED=0

# One line for each resource, and the totals at the end.
report() { # <resource> <created|updated|unchanged>
  case "$2" in
    created) CREATED=$((CREATED + 1)) ;;
    updated) UPDATED=$((UPDATED + 1)) ;;
    *) UNCHANGED=$((UNCHANGED + 1)) ;;
  esac
  if [ "$DRY_RUN" = 1 ] && [ "$2" != unchanged ]; then echo "$1: would be $2"; else echo "$1: $2"; fi
}

# Every item of a list command, page by page, as one JSON array.
list_all() { # <command>
  rm -f "$TMP"/page-*
  PAGE=1
  while :; do
    lumo "$1" list --page "$PAGE" -o json > "$TMP/page-$PAGE"
    [ "$(jq '(.pagination // .meta).hasNextPage' "$TMP/page-$PAGE")" = true ] || break
    PAGE=$((PAGE + 1))
  done
  jq -s '[.[].data[]]' "$TMP"/page-*
}

# The CLI prints an error as JSON on standard output when -o json is set.
fail() { # <answer>
  echo "$1" >&2
  exit 1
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

# 1. Roles, found by their slug. LumoAuth makes the slug from the name when
#    it creates the role.
ROLES=$(list_all roles)
jq -c '.[]' "$CONFIG/roles.json" > "$TMP/roles"
while IFS= read -r WANT <&3; do
  SLUG=$(printf '%s\n' "$WANT" | jq -r .slug)
  NAME=$(printf '%s\n' "$WANT" | jq -r .name)
  DESCRIPTION=$(printf '%s\n' "$WANT" | jq -r .description)
  PERMISSIONS=$(printf '%s\n' "$WANT" | jq -r '.permissions | join(",")')
  if [ -z "$(printf '%s\n' "$ROLES" | jq -r --arg s "$SLUG" '.[] | select(.slug == $s) | .id')" ]; then
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(lumo roles create --name "$NAME" --description "$DESCRIPTION" --permissions "$PERMISSIONS" -o json) || fail "$ANSWER"
      MADE=$(printf '%s\n' "$ANSWER" | jq -r .data.slug)
      if [ "$MADE" != "$SLUG" ]; then
        echo "role \"$NAME\" got the slug $MADE: write that slug in roles.json" >&2
        exit 1
      fi
    fi
    report "role $SLUG" created
    continue
  fi
  HAVE=$(lumo roles get "$SLUG" -o json | jq -c '.data | {name, description, permissions: ([.permissions[] | if type == "object" then .slug else . end] | sort)}')
  if [ "$HAVE" = "$(printf '%s\n' "$WANT" | jq -c '{name, description, permissions: (.permissions | sort)}')" ]; then
    report "role $SLUG" unchanged
  else
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(lumo roles update "$SLUG" --name "$NAME" --description "$DESCRIPTION" --permissions "$PERMISSIONS" -o json) || fail "$ANSWER"
    fi
    report "role $SLUG" updated
  fi
done 3< "$TMP/roles"

# 2. Applications for a server, found by their name. LumoAuth gives each one
#    a client ID and a client secret.
APPS=$(list_all apps)
jq -c '.[]' "$CONFIG/applications.json" > "$TMP/apps"
while IFS= read -r WANT <&3; do
  NAME=$(printf '%s\n' "$WANT" | jq -r .name)
  URIS=$(printf '%s\n' "$WANT" | jq -r '.redirectUris | join(",")')
  CLIENT_ID=$(printf '%s\n' "$APPS" | jq -r --arg n "$NAME" '[.[] | select(.name == $n)][0].clientId // empty')
  if [ -z "$CLIENT_ID" ]; then
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(lumo apps create --name "$NAME" --redirect-uris "$URIS" -o json) || fail "$ANSWER"
    fi
    report "application \"$NAME\"" created
    # The application is confidential, so LumoAuth returns its client secret once.
    [ "$DRY_RUN" = 1 ] || save_secret "$ANSWER" "$(printf '%s\n' "$ANSWER" | jq -r .data.clientId).secret"
    continue
  fi
  HAVE=$(lumo apps get "$CLIENT_ID" -o json | jq -c '.data.redirectUris | sort')
  if [ "$HAVE" = "$(printf '%s\n' "$WANT" | jq -c '.redirectUris | sort')" ]; then
    report "application \"$NAME\"" unchanged
  else
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(lumo apps update "$CLIENT_ID" --redirect-uris "$URIS" -o json) || fail "$ANSWER"
    fi
    report "application \"$NAME\"" updated
  fi
done 3< "$TMP/apps"

# 3. Webhooks, found by their address.
HOOKS=$(list_all webhooks)
jq -c '.[]' "$CONFIG/webhooks.json" > "$TMP/hooks"
while IFS= read -r WANT <&3; do
  URL=$(printf '%s\n' "$WANT" | jq -r .url)
  EVENTS=$(printf '%s\n' "$WANT" | jq -r '.events | join(",")')
  HAVE=$(printf '%s\n' "$HOOKS" | jq -c --arg u "$URL" '[.[] | select(.url == $u)][0] // empty')
  if [ -z "$HAVE" ]; then
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(lumo webhooks create --url "$URL" --events "$EVENTS" -o json) || fail "$ANSWER"
    fi
    report "webhook $URL" created
    [ "$DRY_RUN" = 1 ] || save_secret "$ANSWER" "webhook-$(printf '%s\n' "$ANSWER" | jq -r .data.id).secret"
    continue
  fi
  if [ "$(printf '%s\n' "$HAVE" | jq -c '.events | sort')" = "$(printf '%s\n' "$WANT" | jq -c '.events | sort')" ]; then
    report "webhook $URL" unchanged
  else
    if [ "$DRY_RUN" != 1 ]; then
      ANSWER=$(lumo webhooks update "$(printf '%s\n' "$HAVE" | jq -r .id)" --events "$EVENTS" -o json) || fail "$ANSWER"
    fi
    report "webhook $URL" updated
  fi
done 3< "$TMP/hooks"

if [ "$DRY_RUN" != 1 ]; then
  echo "$CREATED created, $UPDATED updated, $UNCHANGED unchanged"
else
  echo "$CREATED to create, $UPDATED to update, $UNCHANGED unchanged"
  [ $((CREATED + UPDATED)) = 0 ] || exit 2
fi
