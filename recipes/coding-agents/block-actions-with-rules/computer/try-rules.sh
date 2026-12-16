#!/bin/sh
# Asks Lumo Tether about five actions, as Claude Code asks before it runs a
# tool. Run it on an enrolled computer, as root, so that it can sync.
#
#   sh try-rules.sh
set -eu

# The account of the developer on this computer.
id ada > /dev/null 2>&1 || useradd --create-home ada

# Load the newest rules. A scheduled job does this on a real computer.
lumo-tether sync

# Claude Code sends the action as JSON to the hook, and reads the answer. An
# empty answer means that no rule blocks the action: the coding tool then asks
# the developer as usual.
ask() {
  ANSWER=$(printf '{"session_id":"rules-demo","cwd":"/srv/shop","hook_event_name":"PreToolUse","tool_name":"%s","tool_input":%s,"tool_use_id":"demo"}' "$2" "$3" |
    runuser -u ada -- lumo-tether hook --tool claude-code --event PreToolUse)
  REASON=$(printf '%s' "$ANSWER" | sed -n 's/.*"permissionDecisionReason":"\([^"]*\) (Lumo Tether rule.*/\1/p')
  echo "$1 -> ${REASON:-not blocked}"
}

ask "git push origin feature" Bash '{"command":"git push origin feature"}'
ask "git push --force-with-lease" Bash '{"command":"git push --force-with-lease origin feature"}'
ask "git push origin main --force" Bash '{"command":"git push origin main --force"}'
ask "read .env" Read '{"file_path":"/srv/shop/.env"}'
ask "delete a repository" mcp__github__delete_repository '{"repo":"shop"}'

# Send the decisions to LumoAuth.
lumo-tether sync
