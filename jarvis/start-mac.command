#!/bin/bash
cd "$(dirname "$0")" || exit 1
# The installation keeps its own copy of Node.js in a folder next to this one.
export PATH="$PWD/../node/bin:$PATH:/usr/local/bin:/opt/homebrew/bin"
# Some antivirus programs check secure connections with a certificate of their own. The Mac trusts it, and so will Node.js.
export NODE_USE_SYSTEM_CA=1

needs_node() {
  echo
  echo "  Jarvis needs Node.js, which is free. The page that opens now explains how to install it."
  echo
  open docs/install-node.html
  exit 1
}

command -v node >/dev/null 2>&1 || needs_node
node start.cjs
status=$?
[ "$status" -eq 20 ] && needs_node
exit "$status"
