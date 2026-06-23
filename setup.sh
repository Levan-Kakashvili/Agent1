#!/usr/bin/env bash
# ============================================================
#  setup.sh - first-run requirement check & auto-install (macOS / Linux)
#
#  Called by run.command / run.sh BEFORE starting. Checks for git,
#  Node.js and the Claude CLI and installs whatever is missing
#  (Homebrew on macOS; apt/dnf/pacman on Linux; npm for Claude).
#
#  Exit codes:  0 = ready   2 = a tool is missing and could not be installed
# ============================================================
set -u

have(){ command -v "$1" >/dev/null 2>&1; }
OS="$(uname -s)"
MISSING=""

echo "============================================================"
echo "  First-run check: Node.js, git, and the Claude CLI"
echo "============================================================"

# --- pick a package manager ---
PM=""
if [ "$OS" = "Darwin" ]; then
  if ! have brew; then
    echo "  Homebrew not found - installing it (follow any prompts)..."
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || true
    # make brew available in this session if it landed in the common spots
    [ -x /opt/homebrew/bin/brew ] && eval "$(/opt/homebrew/bin/brew shellenv)"
    [ -x /usr/local/bin/brew ] && eval "$(/usr/local/bin/brew shellenv)"
  fi
  have brew && PM="brew"
else
  if have apt-get; then PM="apt"; elif have dnf; then PM="dnf"; elif have pacman; then PM="pacman"; fi
fi

pm_install(){ # $1 = package name
  case "$PM" in
    brew)   brew install "$1" ;;
    apt)    sudo apt-get update -y && sudo apt-get install -y "$1" ;;
    dnf)    sudo dnf install -y "$1" ;;
    pacman) sudo pacman -S --noconfirm "$1" ;;
    *)      return 1 ;;
  esac
}

# --- git ---
if have git; then echo "  [x] git is installed."
else
  echo "  [ ] git is NOT installed - installing..."
  pm_install git || MISSING="$MISSING git"
fi

# --- Node.js ---
if have node; then echo "  [x] Node.js is installed."
else
  echo "  [ ] Node.js is NOT installed - installing..."
  if [ "$PM" = "apt" ]; then pm_install nodejs; pm_install npm; else pm_install node || pm_install nodejs; fi
  have node || MISSING="$MISSING Node.js"
fi

# --- Claude CLI ---
if have claude; then echo "  [x] Claude CLI is installed."
else
  if have npm; then
    echo "  [ ] Claude CLI is NOT installed - installing via npm..."
    npm install -g @anthropic-ai/claude-code 2>/dev/null \
      || sudo npm install -g @anthropic-ai/claude-code \
      || true
    have claude || MISSING="$MISSING Claude"
  else
    MISSING="$MISSING Claude(needs-Node-first)"
  fi
fi

echo "------------------------------------------------------------"
if [ -n "$MISSING" ]; then
  echo "  Sorry - these could not be installed automatically:$MISSING"
  echo "  Please install them by hand, then double-click run.command again:"
  echo "    Node.js : https://nodejs.org   (click the big green LTS button)"
  echo "    git     : https://git-scm.com/downloads"
  echo "    Claude  : after Node.js, run:  npm install -g @anthropic-ai/claude-code"
  exit 2
fi
echo "  All set - everything is installed."
echo "============================================================"
exit 0
