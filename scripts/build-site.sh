#!/bin/sh
# Assemble the GitHub Pages site into the given folder (default: _site).
set -e
out=${1:-_site}
rm -rf "$out" && mkdir -p "$out/assets/screens"
cp site/index.html "$out/"
cp web/public/favicon.svg docs/assets/*.svg "$out/assets/"
for s in pulse sessions detail analytics vault; do
  cp "web/screenshots/$s-dark.png" "web/screenshots/$s-light.png" "$out/assets/screens/"
done
cp web/screenshots/search-dark.png "$out/assets/screens/"
touch "$out/.nojekyll"
