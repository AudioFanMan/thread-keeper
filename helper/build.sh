#!/bin/sh
# Builds the helper for Windows, macOS and Linux and packs one zip per system into ../dist
set -e
cd "$(dirname "$0")"
OUT=../dist; TMP=$(mktemp -d)
mkdir -p "$OUT"
b() { CGO_ENABLED=0 GOOS=$1 GOARCH=$2 go build -trimpath -ldflags "-s -w" -o "$3" .; }
mkdir -p "$TMP/windows" "$TMP/macos" "$TMP/linux"
b windows amd64 "$TMP/windows/thread-keeper-helper.exe"
b darwin  amd64 "$TMP/macos/thread-keeper-helper-intel"
b darwin  arm64 "$TMP/macos/thread-keeper-helper-arm64"
b linux   amd64 "$TMP/linux/thread-keeper-helper-amd64"
b linux   arm64 "$TMP/linux/thread-keeper-helper-arm64"
cp scripts/*windows.cmd scripts/README.txt "$TMP/windows/"
cp scripts/*macos.command scripts/README.txt "$TMP/macos/"
cp scripts/*linux.sh scripts/README.txt "$TMP/linux/"
for os in windows macos linux; do
  rm -f "$OUT/thread-keeper-helper-$os.zip"
  (cd "$TMP" && mv $os thread-keeper-helper-$os && zip -qrX "$OLDPWD/$OUT/thread-keeper-helper-$os.zip" thread-keeper-helper-$os)
done
rm -rf "$TMP"
ls -l "$OUT"/thread-keeper-helper-*.zip
