#!/usr/bin/env bash
# Pinned Blender toolchain (LTS). Change the pin only in its own commit with the reason.
# Sourced by the other scripts here; reuses the Godot pins and QA-path guard.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../godot/tools" && pwd)/env.sh"

BLENDER_VERSION="5.2.6"
BLENDER_NAME="blender-${BLENDER_VERSION}-linux-x64"
BLENDER_URL="https://download.blender.org/release/Blender${BLENDER_VERSION%.*}/${BLENDER_NAME}.tar.xz"
# Official blender-5.2.6.sha256 from the same folder (checked 2026-12-22).
BLENDER_SHA256="cb46b4a3f2cb033e4a1813d024ca5b184bd8738194e5aca8e6d313cd8a4cde4e"

# Disposable 3D evidence; arena_qa_subdir now guards this folder.
ARENA_QA_DIR="$ARENA_REPO_ROOT/work/qa/art3d"
ART3D_TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARENA_BLENDER_HOME="${ARENA_BLENDER_HOME:-$HOME/.cache/arena-blender}"
BLENDER_BIN="${BLENDER_BIN:-$ARENA_BLENDER_HOME/$BLENDER_NAME/blender}"

# blender_ui <script.py> [args...]: run a script with a real GL context under Xvfb. EEVEE needs
# this in the cloud container, which has no libEGL for `blender -b`. The script must quit Blender.
# Software rendering takes seconds per frame: render long clips in frame ranges.
blender_ui() {
  local script="$1"; shift
  timeout "${BLENDER_TIMEOUT:-1800}" xvfb-run -a -s "-screen 0 1280x800x24" \
    "$BLENDER_BIN" --factory-startup --gpu-backend opengl --python-exit-code 1 -P "$script" -- "$@"
}
