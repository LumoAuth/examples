#!/bin/sh
set -eu

# Installs the `lumoauth-mcp-management` agent skill from lumoauth/agent-skills
# and optionally writes the matching MCP server config for Claude Code, Cursor
# or VS Code.
#
# Examples:
#   sh client-config/install-skill.sh
#   sh client-config/install-skill.sh --client claude-code
#   sh client-config/install-skill.sh --client cursor --eu
#   sh client-config/install-skill.sh --client vscode
#   sh client-config/install-skill.sh --verify-only

REPO="lumoauth/agent-skills"
SKILL="lumoauth-mcp-management"
REGION_URL="https://app.lumoauth.dev/mcp"
CLIENT=""
VERIFY_ONLY=0
GLOBAL_INSTALL=0

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
APP_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

usage() {
  cat <<'EOF'
Usage: sh client-config/install-skill.sh [options]

Installs the `lumoauth-mcp-management` skill with `npx skills add` and
optionally installs a project MCP server configuration file.

Options:
  --client <name>   Write project MCP config for: claude-code, cursor, vscode
  --eu              Use the EU regional MCP address (https://eu.app.lumoauth.dev/mcp)
  -g, --global      Install the skill globally under your home directory
  --verify-only     Skip installation and check whether the skill is installed
  -h, --help        Show this help message
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --client)
      [ "$#" -ge 2 ] || { printf 'Error: --client requires a value.\n' >&2; exit 1; }
      CLIENT="$2"
      shift 2
      ;;
    --eu)
      REGION_URL="https://eu.app.lumoauth.dev/mcp"
      shift
      ;;
    -g|--global)
      GLOBAL_INSTALL=1
      shift
      ;;
    --verify-only)
      VERIFY_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Error: unknown option "%s". Run with --help.\n' "$1" >&2
      exit 1
      ;;
  esac
done

write_mcp_config() {
  case "$CLIENT" in
    "")
      return 0
      ;;
    claude-code)
      SRC="$SCRIPT_DIR/claude-code.mcp.json"
      DEST="$APP_ROOT/.mcp.json"
      ;;
    cursor)
      SRC="$SCRIPT_DIR/cursor.mcp.json"
      DEST="$APP_ROOT/.cursor/mcp.json"
      ;;
    vscode)
      SRC="$SCRIPT_DIR/vscode.mcp.json"
      DEST="$APP_ROOT/.vscode/mcp.json"
      ;;
  esac

  mkdir -p "$(dirname "$DEST")"
  sed "s|https://app\.lumoauth\.dev/mcp|$REGION_URL|g" "$SRC" > "$DEST"
  printf 'Wrote MCP client config: %s (%s)\n' "$DEST" "$REGION_URL"
}

case "$CLIENT" in
  ""|claude-code|cursor|vscode) ;;
  *)
    printf 'Error: unsupported --client "%s" (expected claude-code, cursor, or vscode).\n' "$CLIENT" >&2
    exit 1
    ;;
esac

if [ "$VERIFY_ONLY" -eq 0 ]; then
  if ! command -v npx >/dev/null 2>&1; then
    printf 'Error: npx is required. Install Node.js 20 or later and try again.\n' >&2
    exit 1
  fi

  # With --client the skill goes to that coding agent only, and nothing is asked.
  set -- add "$REPO" --skill "$SKILL"
  case "$CLIENT" in
    claude-code|cursor) set -- "$@" -a "$CLIENT" -y ;;
    vscode) set -- "$@" -a github-copilot -y ;;
  esac
  [ "$GLOBAL_INSTALL" -eq 0 ] || set -- "$@" -g

  printf 'Installing %s from %s...\n' "$SKILL" "$REPO"
  (cd "$APP_ROOT" && npx skills "$@")
fi

write_mcp_config

FOUND=""
for dir in \
  "$APP_ROOT/.agents/skills" \
  "$APP_ROOT/.claude/skills" \
  "$APP_ROOT/.cursor/skills" \
  "$APP_ROOT/.codex/skills" \
  "$APP_ROOT/.github/skills" \
  "${HOME:-}/.agents/skills" \
  "${HOME:-}/.claude/skills" \
  "${HOME:-}/.cursor/skills" \
  "${HOME:-}/.codex/skills" \
  "${HOME:-}/.copilot/skills"
do
  if [ -f "$dir/$SKILL/SKILL.md" ]; then
    FOUND="$dir/$SKILL/SKILL.md"
    break
  fi
done

if [ -z "$FOUND" ]; then
  printf 'Skill %s/SKILL.md was not found in standard skill directories.\n' "$SKILL" >&2
  printf 'Run: npx skills add %s --skill %s\n' "$REPO" "$SKILL" >&2
  exit 1
fi

printf '\nVerified skill: %s\n' "$FOUND"
printf 'MCP server URL: %s\n' "$REGION_URL"
printf 'Next steps:\n'
printf '  1. Connect the LumoAuth MCP server in your coding agent.\n'
printf '     Claude Code CLI alternative:\n'
printf '       claude mcp add --transport http lumoauth %s\n' "$REGION_URL"
printf '  2. Sign in to your sandbox organization and choose the access per area.\n'
printf '  3. Hand checklist/ONBOARDING_CHECKLIST.md to your coding agent.\n'
