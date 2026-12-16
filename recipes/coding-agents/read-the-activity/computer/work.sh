#!/bin/sh
# Plays one short session of Claude Code on an enrolled computer, so that
# there is something to read. The coding tool sends the same JSON to the same
# hook. Run it as root, so that it can sync.
#
#   sh work.sh
set -eu

# The account of the developer on this computer.
id ada > /dev/null 2>&1 || useradd --create-home ada

# Load the newest rules first.
lumo-tether sync > /dev/null

SESSION="demo-$(date +%s)"
event() {
  printf '{"session_id":"%s","cwd":"/srv/shop","hook_event_name":"%s"%s}' "$SESSION" "$1" "$2" |
    runuser -u ada -- lumo-tether hook --tool claude-code --event "$1" > /dev/null
}

event SessionStart ',"source":"startup","model":"claude-sonnet-5"'
event UserPromptSubmit ',"prompt":"Run the tests and fix the price rounding."'
event PostToolUse ',"tool_name":"Bash","tool_input":{"command":"npm test"},"tool_response":{"stdout":"1 failing"},"tool_use_id":"t1","duration_ms":4120'
event PostToolUse ',"tool_name":"Edit","tool_input":{"file_path":"/srv/shop/price.js","old_string":"Math.floor(x)","new_string":"Math.round(x)"},"tool_response":{"ok":true},"tool_use_id":"t2"'
event PreToolUse ',"tool_name":"Bash","tool_input":{"command":"git push --force origin main"},"tool_use_id":"t3"'
event SessionEnd ',"reason":"exit"'

# A scheduled job does this every 5 minutes on a real computer.
lumo-tether sync
