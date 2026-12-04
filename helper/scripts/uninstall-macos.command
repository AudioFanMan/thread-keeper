#!/bin/bash
# Thread Keeper Helper - uninstaller for macOS. Your library folder is not touched.
DEST="$HOME/Library/Application Support/ThreadKeeperHelper"
[ -x "$DEST/thread-keeper-helper" ] && "$DEST/thread-keeper-helper" --uninstall
rm -rf "$DEST"
echo "Thread Keeper Helper has been removed."
read -n 1 -s -r -p "Press any key to close this window"
