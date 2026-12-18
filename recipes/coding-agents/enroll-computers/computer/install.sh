#!/bin/sh
# Turns a fresh Linux container into an enrolled computer. Run it as root.
# It is a short form of the install script that the portal gives you for real
# computers. That one also adds a scheduled job that syncs every 5 minutes.
#
#   ORG_URL=https://app.lumoauth.dev/orgs/acme-corp TETHER_TOKEN=lce_... sh install.sh
set -eu

if ! command -v curl > /dev/null; then
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates > /dev/null 2>&1
fi

# 1. Download the latest release and check it against its checksum.
case "$(uname -m)" in x86_64) ARCH=amd64 ;; *) ARCH=arm64 ;; esac
RELEASES=https://github.com/LumoAuth/tether-releases/releases
VERSION=$(curl -fsSLo /dev/null -w '%{url_effective}' "$RELEASES/latest")
VERSION=${VERSION##*/v}
FILE="lumo-tether_${VERSION}_linux_${ARCH}"
cd "$(mktemp -d)"
curl -fsSLO "$RELEASES/download/v$VERSION/$FILE.tar.gz"
curl -fsSLO "$RELEASES/download/v$VERSION/checksums.txt"
grep " $FILE.tar.gz\$" checksums.txt | sha256sum -c -
tar -xzf "$FILE.tar.gz"
install -m 0755 "$FILE/lumo-tether" /usr/local/bin/lumo-tether

# 2. Enroll the computer with the token. Nobody signs in. Create the two
#    folders first: every user may read the rules, only root may change them,
#    and every user may add records. Without these folders, enroll --managed
#    makes the first one readable by root only, and then the coding agents of
#    ordinary users record nothing and get no rules.
install -d -m 0755 /var/lib/lumo-tether
install -d -m 1733 /var/spool/lumo-tether
[ -f /var/lib/lumo-tether/config.json ] ||
  lumo-tether enroll --managed --url "$ORG_URL" --token "$TETHER_TOKEN"

# 3. Connect the coding tools of every user, then send the first report.
#    This container has no coding tool, so the script names one.
lumo-tether install-hooks --scope system --tool claude-code
lumo-tether sync
