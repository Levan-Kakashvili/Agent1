#!/usr/bin/env bash
#
# Agent1 — autonomous Supervisor launcher (macOS / Linux)
#
# Asks ONE question: the path to your project description (file or folder).
# Then runs Claude Code headless + autonomous, in a resume loop that survives
# power cycles (each iteration reconstructs state from disk: git + task ledger).
#
# Usage:
#   ./run.sh                       # will prompt for the description path
#   ./run.sh /path/to/description  # path given as argument (no prompt)
#
# Env overrides:
#   CLAUDE_MODEL=opus   MAX_ITERS=100
#
set -euo pipefail

# --- locate this script's directory (Agent1) ---
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROMPT_FILE="$SCRIPT_DIR/supervisor_prompt.md"

MODEL="${CLAUDE_MODEL:-opus}"
MAX_ITERS="${MAX_ITERS:-100}"

# --- preflight ---
if ! command -v claude >/dev/null 2>&1; then
  echo "ERROR: 'claude' CLI not found on PATH. Install Claude Code first:" >&2
  echo "       https://claude.com/claude-code" >&2
  exit 1
fi
if [ ! -f "$PROMPT_FILE" ]; then
  echo "ERROR: operating manual not found: $PROMPT_FILE" >&2
  exit 1
fi

# --- the ONE question: project description path ---
LAST_FILE="$SCRIPT_DIR/last_project.txt"
DESC="${1:-}"

# If no path given, offer to continue the last project (double-click resume).
if [ -z "$DESC" ] && [ -f "$LAST_FILE" ]; then
  SAVED="$(cat "$LAST_FILE")"
  echo "You last worked on:  $SAVED"
  echo
  echo "  - Press ENTER to CONTINUE that project, or"
  echo "  - Drag your project file into this window (or type its path) to start a new one,"
  echo "    then press ENTER."
  printf "Your choice: "
  read -r ANS
  if [ -z "$ANS" ]; then DESC="$SAVED"; else DESC="$ANS"; fi
fi

# Still nothing? Ask for the project file (first run).
if [ -z "$DESC" ]; then
  echo
  echo "  Drag your project description file into this window now"
  echo "  (or type its full path), then press ENTER:"
  printf "Project file/folder: "
  read -r DESC
fi

DESC="${DESC/#\~/$HOME}"                 # expand ~
DESC="${DESC%\"}"; DESC="${DESC#\"}"     # strip surrounding quotes if pasted
DESC="${DESC%\'}"; DESC="${DESC#\'}"     # strip single quotes if pasted
if [ ! -e "$DESC" ]; then
  echo "ERROR: that path does not exist: $DESC" >&2
  read -r -p "Press ENTER to close..." _ || true
  exit 1
fi
DESC="$(cd "$(dirname "$DESC")" && pwd)/$(basename "$DESC")"   # absolutize
printf '%s\n' "$DESC" > "$LAST_FILE"     # remember for double-click resume

# --- workspace = the description folder, or the file's parent folder ---
if [ -d "$DESC" ]; then WORKSPACE="$DESC"; else WORKSPACE="$(dirname "$DESC")"; fi
mkdir -p "$WORKSPACE/.claude/state" "$WORKSPACE/.claude/logs"
MARKER="$WORKSPACE/.claude/state/PROJECT_COMPLETE"

echo "------------------------------------------------------------"
echo " Workspace (project built here): $WORKSPACE"
echo " Project description:            $DESC"
echo " Model:                          $MODEL    Max iterations: $MAX_ITERS"
echo " Operating manual:               $PROMPT_FILE"
echo "------------------------------------------------------------"
echo " NOTE: runs with --dangerously-skip-permissions (full autonomy)."
echo "       Run only in an environment you trust."
echo "------------------------------------------------------------"

INIT_PROMPT="You are the autonomous Supervisor agent. Read the operating manual at '$PROMPT_FILE' IN FULL and follow it exactly. The project description is located at: '$DESC'. Your working directory is this project workspace. Perform first-run initialization, decompose the work into the task ledger, and begin implementing autonomously. Never ask the user any questions."
RESUME_PROMPT="You are the autonomous Supervisor agent. Read the operating manual at '$PROMPT_FILE' IN FULL and follow it exactly. RESUME the in-progress project: perform the startup/resume ritual (read .claude/state/tasks.json, MEMORY.md, memory/, and 'git log'; reconcile against files on disk), then continue from the first runnable unfinished task. The project description is at: '$DESC'. Never ask the user any questions."

PROMPT="$INIT_PROMPT"
i=0
while [ "$i" -lt "$MAX_ITERS" ]; do
  i=$((i + 1))
  if [ -f "$MARKER" ]; then
    echo "==> PROJECT_COMPLETE marker present. Stopping."
    break
  fi
  echo "==================== Supervisor iteration $i / $MAX_ITERS ===================="
  LOG="$WORKSPACE/.claude/logs/iteration_$i.log"
  if ( cd "$WORKSPACE" && claude -p "$PROMPT" \
        --model "$MODEL" \
        --dangerously-skip-permissions \
        --add-dir "$SCRIPT_DIR" 2>&1 | tee "$LOG" ); then
    :
  else
    echo "WARN: claude exited non-zero on iteration $i (see $LOG). Pausing before retry." >&2
    sleep 5
  fi
  # Loud banner if the agent left unchecked human items.
  if [ -f "$WORKSPACE/HUMAN_TODO.md" ] && grep -q "\[ \]" "$WORKSPACE/HUMAN_TODO.md" 2>/dev/null; then
    PENDING=$(grep -c "\[ \]" "$WORKSPACE/HUMAN_TODO.md" 2>/dev/null || echo "?")
    bash "$SCRIPT_DIR/alert.sh" "$PENDING item(s) need a human. File: $WORKSPACE/HUMAN_TODO.md"
  fi
  PROMPT="$RESUME_PROMPT"
done

echo
if [ -f "$MARKER" ]; then
  echo "============================================================"
  echo " ✅ DONE. Your project is finished. See: $WORKSPACE"
  echo "============================================================"
  cat "$MARKER" || true
else
  echo " Stopped after $MAX_ITERS rounds without finishing."
  echo " To continue: just DOUBLE-CLICK run.command again and press ENTER."
fi
echo
read -r -p " (You can close this window now. Press ENTER.) " _ || true
