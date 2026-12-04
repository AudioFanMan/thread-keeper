#!/bin/sh
# Thread Keeper Helper - uninstaller for Linux. Your library folder is not touched.
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/thread-keeper-helper"
[ -x "$DEST/thread-keeper-helper" ] && "$DEST/thread-keeper-helper" --uninstall
rm -rf "$DEST"
echo "Thread Keeper Helper has been removed."
