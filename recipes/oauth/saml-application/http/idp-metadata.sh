#!/bin/sh
# Reads the SAML metadata of your organization, and prints the values that a
# service provider asks for, with curl.
#
#   sh oauth/saml-application/http/idp-metadata.sh
#
# The script needs curl, xmllint and openssl. The metadata is public: no key.
set -eu

METADATA_URL="$LUMOAUTH_URL/orgs/$LUMOAUTH_ORG_ID/saml/idp/metadata"
METADATA=$(curl --silent --show-error --fail "$METADATA_URL")

# The XML uses namespaces, so the paths name each element by its local name.
value() { printf '%s' "$METADATA" | xmllint --xpath "string($1)" -; }
SSO='//*[local-name()="SingleSignOnService"]'
SLO='//*[local-name()="SingleLogoutService"]'

echo "metadata URL: $METADATA_URL"
echo "IdP entity ID: $(value '//*[local-name()="EntityDescriptor"]/@entityID')"
echo "SSO URL: $(value "$SSO[1]/@Location") (HTTP-Redirect and HTTP-POST)"
echo "SLO URL: $(value "$SLO[1]/@Location")"

# The certificate that the service provider uses to check the signatures.
CERTIFICATE=$(value '(//*[local-name()="X509Certificate"])[1]' | tr -d ' \n')
printf -- '-----BEGIN CERTIFICATE-----\n%s\n-----END CERTIFICATE-----\n' "$CERTIFICATE" \
  | fold -w 64 \
  | openssl x509 -noout -enddate -fingerprint -sha256 \
  | sed 's/^notAfter=/certificate expires: /; s/^sha256 Fingerprint=/certificate SHA-256: /; s/^SHA256 Fingerprint=/certificate SHA-256: /'
