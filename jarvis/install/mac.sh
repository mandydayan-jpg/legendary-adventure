#!/bin/bash
# Installs Jarvis on a Mac. No administrator rights are needed. In Terminal:
#   curl -fsSL https://raw.githubusercontent.com/mandydayan-jpg/legendary-adventure/refs/heads/claude/zen-fermi-xtixs0/jarvis/install/mac.sh | bash
# Jarvis and its own copy of Node.js go to one folder, and the Jarvis program is added to the desktop.
# Running it again brings the newest version. The settings and the contacts are kept
# in another folder, so they stay.
set -euo pipefail

APP_ARCHIVE=https://github.com/mandydayan-jpg/legendary-adventure/archive/refs/heads/claude/zen-fermi-xtixs0.tar.gz
NODE_VERSION=v24.24.0
TARGET="$HOME/Applications/Jarvis"

stop() {
  printf '\n  %s\n\n' "$1"
  exit 1
}

download() {
  curl --fail --location --retry 3 --connect-timeout 30 --progress-bar --output "$2" "$1" ||
    stop "The download did not work. Check the internet connection, and try again."
}

# All the steps are inside one function, so a script that arrived only in part does nothing.
main() {
  local node_name node_sha256 found icon="$HOME/Desktop/Jarvis.app" old_icon="$HOME/Desktop/Jarvis.command"
  case "$(uname -s) $(uname -m)" in
    'Darwin arm64')
      node_name=node-$NODE_VERSION-darwin-arm64
      node_sha256=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
      ;;
    'Darwin x86_64')
      node_name=node-$NODE_VERSION-darwin-x64
      node_sha256=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
      ;;
    *) stop "This installation is for a Mac. For Windows there is Jarvis-Install.bat." ;;
  esac

  # An open Jarvis closes here by itself, and opens again at the end. An older version has to be closed by hand.
  if [ -f "$TARGET/app/server/running.js" ] && [ -x "$TARGET/node/bin/node" ]; then
    "$TARGET/node/bin/node" "$TARGET/app/start.cjs" close </dev/null || true
  fi
  if curl --silent --noproxy '*' --max-time 3 http://127.0.0.1:4777/api/ping | grep -q jarvis; then
    stop "Jarvis is open now. Close its black window, and try again."
  fi

  printf '\n  Installing Jarvis. It can take a few minutes. Keep this window open.\n\n'
  mkdir -p "$TARGET"
  cd "$TARGET"
  rm -rf new
  mkdir new

  if [ "$(node/bin/node --version 2>/dev/null || true)" != "$NODE_VERSION" ]; then
    echo "  1 of 3: Node.js, the free engine that runs Jarvis"
    download "https://nodejs.org/dist/$NODE_VERSION/$node_name.tar.gz" new/node.tar.gz
    echo "$node_sha256  new/node.tar.gz" | shasum -a 256 -c >/dev/null 2>&1 ||
      stop "The file was damaged on the way. Try again."
    tar -xzf new/node.tar.gz -C new
    "new/$node_name/bin/node" --version >/dev/null 2>&1 || stop "Jarvis needs macOS 13.5 or newer."
    rm -rf node
    mv "new/$node_name" node
  fi

  echo "  2 of 3: Jarvis"
  download "$APP_ARCHIVE" new/jarvis.tar.gz
  tar -xzf new/jarvis.tar.gz -C new
  found=$(echo new/legendary-adventure-*/jarvis)
  [ -f "$found/start.cjs" ] || stop "The file was damaged on the way. Try again."
  rm -rf old
  if [ -d app ]; then mv app old; fi
  mv "$found" app
  rm -rf old new

  echo "  3 of 3: The Jarvis icon"
  if { rm -rf "$icon" && cp -R "$TARGET/app/install/Jarvis.app" "$icon"; } 2>/dev/null; then
    codesign --force --sign - "$icon" 2>/dev/null || true
    # The icon of the earlier versions, which opened a Terminal window.
    if grep -q Jarvis/app/start-mac.command "$old_icon" 2>/dev/null; then rm -f "$old_icon"; fi
    printf '\n  The Jarvis icon is on the desktop. From now on, open Jarvis with it.\n'
  else
    printf '\n  The icon could not be added. From now on, open Jarvis with this file:\n  %s\n' "$TARGET/app/start-mac.command"
  fi
  exec "$TARGET/app/start-mac.command" </dev/null
}

main
