#!/bin/bash
# Thread Keeper Helper - installer for macOS (double-click it; no administrator rights needed)
set -e
cd "$(dirname "$0")"
case "$(uname -m)" in
  arm64) BIN=thread-keeper-helper-arm64 ;;
  *)     BIN=thread-keeper-helper-intel ;;
esac
DEST="$HOME/Library/Application Support/ThreadKeeperHelper"
echo "Installing Thread Keeper Helper into $DEST"
mkdir -p "$DEST"
cp "$BIN" "$DEST/thread-keeper-helper"
chmod 755 "$DEST/thread-keeper-helper"
# The program is not signed by Apple: remove the "downloaded from the internet" mark so macOS lets it run
xattr -d com.apple.quarantine "$DEST/thread-keeper-helper" 2>/dev/null || true
"$DEST/thread-keeper-helper" --install
echo
echo "Done. Restart Firefox, then open Thread Keeper's library: Settings, Data folder."
read -n 1 -s -r -p "Press any key to close this window"
