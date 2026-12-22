#!/usr/bin/env bash
# Idempotent: installs the pinned Blender (SHA-256 checked) outside the repository.
# If the host answers 403/407, stop and report it; do not route around the proxy.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"

if [ ! -x "$BLENDER_BIN" ]; then
  mkdir -p "$ARENA_BLENDER_HOME"
  archive="$ARENA_BLENDER_HOME/$BLENDER_NAME.tar.xz"
  echo "bootstrap: downloading $BLENDER_NAME (about 370 MB)"
  curl -sSL --fail -o "$archive" "$BLENDER_URL"
  if ! echo "$BLENDER_SHA256  $archive" | sha256sum --check --quiet; then
    rm -f "$archive"
    echo "bootstrap: SHA-256 mismatch for $BLENDER_NAME" >&2
    exit 3
  fi
  # Unpack beside the target, then move, so an interrupted run never looks installed.
  unpacked="$(mktemp -d "$ARENA_BLENDER_HOME/unpack.XXXXXX")"
  tar -xf "$archive" -C "$unpacked"
  rm -rf "${ARENA_BLENDER_HOME:?}/$BLENDER_NAME"
  mv "$unpacked/$BLENDER_NAME" "$ARENA_BLENDER_HOME/"
  rm -rf "$unpacked" "$archive"
fi
echo "bootstrap: $("$BLENDER_BIN" --version | head -1)"
