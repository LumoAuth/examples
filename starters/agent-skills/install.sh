#!/bin/sh
set -eu

# Install LumoAuth Agent Skills into this project (or globally with -g)
# and verify that the skill files are present on disk.
#
# Examples:
#   sh install.sh                          # install every skill in this project
#   sh install.sh -y                       # the same, without questions
#   sh install.sh --skill lumoauth-nextjs  # install one skill
#   sh install.sh -g                       # install for all projects
#   sh install.sh -a claude-code           # install for Claude Code only
#   sh install.sh --verify-only            # check installed skills without installing

REPO="lumoauth/agent-skills"
VERIFY_ONLY=0
GLOBAL_INSTALL=0
ALL_SKILLS=1

usage() {
  cat <<'EOF'
Usage: sh install.sh [options] [skills CLI flags...]

Installs LumoAuth Agent Skills with `npx skills add lumoauth/agent-skills`
and verifies that `lumoauth-*` skills are present on disk.

Options:
  --verify-only         Skip installation and verify installed skill directories.
  -h, --help            Show this help message.

Common flags passed through to `npx skills add`:
  --skill <name>        Install one skill, for example `lumoauth-nextjs`.
                        Without this flag, the script installs every skill.
  -g, --global          Install for all projects under your home directory.
  -a <agent>            Install for one agent, for example `claude-code`.
  -y, --yes             Ask no questions, for example in CI.
EOF
}

for arg do
  case "$arg" in
    -h|--help)
      usage
      exit 0
      ;;
    --verify-only)
      VERIFY_ONLY=1
      ;;
    -g|--global)
      GLOBAL_INSTALL=1
      ;;
    -s|--skill|--skill=*|--all)
      ALL_SKILLS=0
      ;;
  esac
done

if [ "$VERIFY_ONLY" -eq 0 ]; then
  if ! command -v npx >/dev/null 2>&1; then
    printf 'Error: npx is required. Install Node.js 18 or later and try again.\n' >&2
    exit 1
  fi

  printf 'Installing skills from %s...\n' "$REPO"
  if [ "$ALL_SKILLS" -eq 1 ]; then
    set -- --skill '*' "$@"
  fi
  npx skills add "$REPO" "$@"
fi

FOUND_LIST=""
FOUND_COUNT=0
MATCHED_DIRS=""

check_dir() {
  dir=$1
  [ -d "$dir" ] || return 0
  dir_count=0
  for skill_md in "$dir"/lumoauth-*/SKILL.md; do
    [ -f "$skill_md" ] || continue
    skill_dir=${skill_md%/SKILL.md}
    skill_name=${skill_dir##*/}
    dir_count=$((dir_count + 1))
    case " $FOUND_LIST " in
      *" $skill_name "*) ;;
      *)
        FOUND_LIST="$FOUND_LIST $skill_name"
        FOUND_COUNT=$((FOUND_COUNT + 1))
        ;;
    esac
  done
  if [ "$dir_count" -gt 0 ]; then
    if [ "$dir_count" -eq 1 ]; then
      label="skill"
    else
      label="skills"
    fi
    MATCHED_DIRS="$MATCHED_DIRS
  - $dir ($dir_count $label)"
  fi
}

check_global_dirs() {
  [ -n "${HOME:-}" ] || return 0
  check_dir "$HOME/.agents/skills"
  check_dir "$HOME/.claude/skills"
  check_dir "$HOME/.cursor/skills"
  check_dir "$HOME/.codex/skills"
  check_dir "$HOME/.copilot/skills"
}

if [ "$GLOBAL_INSTALL" -eq 1 ]; then
  check_global_dirs
else
  check_dir ".agents/skills"
  check_dir ".claude/skills"
  check_dir ".cursor/skills"
  check_dir ".codex/skills"
  check_dir ".github/skills"
  # Skills for all projects count only when the script installed nothing itself.
  if [ "$FOUND_COUNT" -eq 0 ] && [ "$VERIFY_ONLY" -eq 1 ]; then
    check_global_dirs
  fi
fi

if [ "$FOUND_COUNT" -eq 0 ]; then
  printf 'No lumoauth-*/SKILL.md files were found in standard skill directories.\n' >&2
  printf 'If you installed to a custom directory, verify that lumoauth-*/SKILL.md exists there.\n' >&2
  exit 1
fi

printf '\nVerified %s LumoAuth skill(s):%s\n' "$FOUND_COUNT" "$MATCHED_DIRS"

case " $FOUND_LIST " in
  *" lumoauth-getting-started "*)
    printf '\nNext step: ask your coding agent to use lumoauth-getting-started, or paste a prompt from prompts.md.\n'
    ;;
  *)
    printf '\nNext step: open your coding agent and paste a matching prompt from prompts.md.\n'
    ;;
esac
