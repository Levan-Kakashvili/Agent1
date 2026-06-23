#!/usr/bin/env bash
# Double-click this file on a Mac to open the Agent1 Control Room dashboard.
# On the first run it checks for / installs Node.js, git and the Claude CLI.
cd "$(dirname "$0")" || exit 1

bash "./setup.sh"
rc=$?
if [ "$rc" != "0" ]; then
  echo
  read -r -p "Press ENTER to close..." _ || true
  exit "$rc"
fi

node "./server.js"
echo
read -r -p "(The server stopped. You can close this window. Press ENTER.) " _ || true
