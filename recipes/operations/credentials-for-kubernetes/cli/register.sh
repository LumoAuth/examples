#!/bin/sh
# Runs in the Job: create the OAuth application of a workload, and store its
# credentials in a Kubernetes Secret. Nobody sees or copies the client secret.
# A second run changes nothing.
set -eu

if kubectl get secret "$SECRET_NAME" --namespace "$APP_NAMESPACE" > /dev/null 2>&1; then
  echo "secret $APP_NAMESPACE/$SECRET_NAME: exists, nothing to do"
  exit 0
fi

# With --output json, the CLI prints an error as JSON too. Show its message,
# and stop.
run_lumo() {
  OUT=$(lumo "$@" --output json) || {
    printf '%s' "$OUT" | jq -r '.message, (.hint // empty)' >&2
    return 1
  }
  printf '%s' "$OUT"
}

# An application without a Secret comes from a run that stopped in between.
# LumoAuth shows a client secret once, so such an application gets a new one.
APPS=$(run_lumo apps list --search "$APP_NAME" --limit 100)
CLIENT_ID=$(printf '%s' "$APPS" | jq -r --arg name "$APP_NAME" '[.data[] | select(.name == $name)][0].clientId // empty')
if [ -n "$CLIENT_ID" ]; then
  ANSWER=$(run_lumo apps rotate-secret "$CLIENT_ID")
  echo "application \"$APP_NAME\": new secret"
else
  ANSWER=$(run_lumo apps create --name "$APP_NAME" --grant-types client_credentials)
  CLIENT_ID=$(printf '%s' "$ANSWER" | jq -r .data.clientId)
  echo "application \"$APP_NAME\": created"
fi

# The Secret goes to kubectl through a pipe, so it is in no argument and in no log.
printf '%s' "$ANSWER" |
  jq --arg name "$SECRET_NAME" --arg id "$CLIENT_ID" --arg issuer "$LUMO_BASE_URL/orgs/$LUMO_ORG/api/v1" '{
    apiVersion: "v1", kind: "Secret", metadata: {name: $name}, type: "Opaque",
    stringData: {ISSUER: $issuer, CLIENT_ID: $id, CLIENT_SECRET: .data.secret}}' |
  kubectl create --namespace "$APP_NAMESPACE" --filename - > /dev/null
echo "secret $APP_NAMESPACE/$SECRET_NAME: created"
