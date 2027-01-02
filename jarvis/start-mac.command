#!/bin/bash
# Opens Jarvis in its own window. The icon on the desktop runs this file with "min", without a Terminal window.
cd "$(dirname "$0")" || exit 1
# The installation keeps its own copy of Node.js in a folder next to this one.
export PATH="$PWD/../node/bin:$PATH:/usr/local/bin:/opt/homebrew/bin"
# Some antivirus programs check secure connections with a certificate of their own. The Mac trusts it, and so will Node.js.
export NODE_USE_SYSTEM_CA=1

# When there is something to read or to wait for, it starts again in Terminal.
again() {
  [ "$1" = min ] || return 0
  open -a Terminal "$PWD/start-mac.command"
  exit 0
}

needs_node() {
  again "$1"
  echo
  echo "  Jarvis needs Node.js, which is free. The page that opens now explains how to install it."
  echo
  open docs/install-node.html
  exit 1
}

command -v node >/dev/null 2>&1 || needs_node "$1"
node start.cjs "$@"
status=$?
[ "$status" -eq 20 ] && needs_node "$1"
[ "$status" -eq 0 ] || again "$1"
[ "$status" -eq 0 ] && [ "$1" != min ] && printf '\n  Jarvis is open in its own window. This one can be closed.\n\n'
exit "$status"
