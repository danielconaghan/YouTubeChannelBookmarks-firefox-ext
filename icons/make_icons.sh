#!/usr/bin/env bash
# Generates simple placeholder PNG icons using ImageMagick if available,
# otherwise creates minimal 1x1 pixel PNGs as stubs.
set -e

SIZES=(16 32 48 128)

if command -v convert &>/dev/null; then
  for size in "${SIZES[@]}"; do
    convert -size "${size}x${size}" \
      -background "#ff0000" \
      -fill white \
      -gravity Center \
      -font "DejaVu-Sans-Bold" \
      -pointsize $((size / 2)) \
      label:"▶" \
      "icon${size}.png"
    echo "Created icon${size}.png"
  done
else
  # Minimal valid 1×1 red PNG (base64) as placeholder
  B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwADhQGAWjR9awAAAABJRU5ErkJggg=="
  for size in "${SIZES[@]}"; do
    echo "$B64" | base64 -d > "icon${size}.png"
    echo "Created stub icon${size}.png (install ImageMagick for proper icons)"
  done
fi
