#!/bin/sh
# Thread Keeper Helper - installer for Linux (no root needed). Run: sh install-linux.sh
set -e
cd "$(dirname "$0")"
case "$(uname -m)" in
  aarch64|arm64) BIN=thread-keeper-helper-arm64 ;;
  *)             BIN=thread-keeper-helper-amd64 ;;
esac
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/thread-keeper-helper"
echo "Installing Thread Keeper Helper into $DEST"
mkdir -p "$DEST"
cp "$BIN" "$DEST/thread-keeper-helper"
chmod 755 "$DEST/thread-keeper-helper"
"$DEST/thread-keeper-helper" --install
echo
echo "Done. Restart Firefox, then open Thread Keeper's library: Settings, Data folder."
echo "Note: Firefox installed as a Snap or Flatpak may not be allowed to start helper programs."
