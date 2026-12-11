#!/usr/bin/env bash
# Builds a zip ready to drag onto Netlify: ./make-netlify.sh
set -euo pipefail
cd "$(dirname "$0")"
VERSION=$(grep -oP "const VERSION = '\K[^']+" sw.js)
OUT=releases/flipbook-studio-netlify-$VERSION
rm -rf "$OUT" "$OUT.zip"
mkdir -p "$OUT"
cp -r index.html styles.css app.js db.js flipbook.js sw.js manifest.webmanifest netlify.toml icons vendor "$OUT"/
(cd releases && zip -qr "$(basename "$OUT").zip" "$(basename "$OUT")")
rm -rf "$OUT"
echo "$OUT.zip"
