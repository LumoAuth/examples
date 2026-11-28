#!/bin/sh
# Gives the hosted sign-in pages the look of Northwind Labs: for the whole
# organization, then a different look for one application.
#
#   sh sign-in/branding/cli/branding.sh
#
# The script needs the lumo CLI and jq.
set -eu

# The CLI reads its own three variables. With them it needs no `lumo login`.
export LUMO_BASE_URL="$LUMOAUTH_URL" LUMO_ORG="$LUMOAUTH_ORG_ID" LUMO_API_KEY="$LUMOAUTH_API_KEY"

# 1. The organization: logo, button colour, a fixed light theme, a title and nine
#    languages. A change through the API is published at once.
lumo settings update branding --data '{
  "enabled": true,
  "logo_url": "https://example.com/northwind/logo.svg",
  "primary_color": "#0f766e",
  "theme": "light",
  "welcome_title": "Welcome to Northwind Labs",
  "locales": ["en", "es", "fr", "de", "pt_BR", "it", "nl", "ja", "ar"],
  "default_locale": "en"
}' > /dev/null

# 2. One application: another colour, another title and a split layout. Empty
#    keys keep the values of the organization.
lumo api PATCH "/clients/$LUMOAUTH_CLIENT_ID/branding" --data '{
  "login": {
    "enabled": true,
    "primary_color": "#7c3aed",
    "welcome_title": "Welcome to Northwind Shop",
    "layout": "split-right"
  }
}' > /dev/null

# 3. Custom CSS for what the settings do not cover. LumoAuth filters it and
#    keeps only the rules that it recognises. A plan without custom CSS refuses it.
lumo settings update branding --set custom_css='.lumo-card { border-radius: 20px; }' > /dev/null ||
  echo "custom CSS was refused: check that your plan includes it"

lumo settings get branding -o json | jq -r '.data | "organization: \(.primary_color), theme \(.theme), \(.locales | length) languages, custom CSS: \(.custom_css)"'
lumo api GET "/clients/$LUMOAUTH_CLIENT_ID/branding" -o json | jq -r '.data.login | "application: \(.primary_color), layout \(.layout), \"\(.welcome_title)\""'
echo "sign-in page: $LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/login"
