#!/usr/bin/env bash
#
# alert.sh - print a loud, colored "HUMAN NEEDED" banner (macOS / Linux).
# Usage: alert.sh "short message about what you need"
#
MSG="${1:-Agent1 is blocked and needs YOU. See HUMAN_TODO.md.}"

RED=$'\033[1;97;41m'   # bold bright-white text on red background
YEL=$'\033[1;93m'      # bold bright yellow
CYN=$'\033[1;96m'      # bold bright cyan
RST=$'\033[0m'
B="::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::"

printf '\a'            # terminal bell - audible nudge
echo
echo "${RED}${B}${RST}"
echo "${RED}::                                                                    ::${RST}"
echo "${RED}::    👼  H U M A N   N E E D E D   —   G O D   M O D E   👼          ::${RST}"
echo "${RED}::                                                                    ::${RST}"
echo "${RED}${B}${RST}"
echo "${YEL}  ⚠  ${MSG}${RST}"
echo "${CYN}  ➜  Agent1 (your head angel) controls the other agents, but only YOU${RST}"
echo "${CYN}     (god mode) can do this part.${RST}"
echo "${CYN}  ➜  Open  HUMAN_TODO.md , do the unchecked [ ] items (simple steps inside).${RST}"
echo "${CYN}  ➜  Then DOUBLE-CLICK 'run.command' (Mac) / 'run.bat' (Windows) again,${RST}"
echo "${CYN}     and press ENTER to continue.${RST}"
echo "${RED}${B}${RST}"
echo
