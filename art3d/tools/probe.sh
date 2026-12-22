#!/usr/bin/env bash
# One synthetic Blender action through both delivery routes: .glb played live in Godot, and
# sprites rendered in Blender. Proves the toolchain, says nothing about character quality.
# Needs art3d/tools/bootstrap.sh and godot/tools/bootstrap.sh. Output: work/qa/art3d/probe/.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
[ -x "$BLENDER_BIN" ] || { echo "probe: run art3d/tools/bootstrap.sh first" >&2; exit 2; }
[ -x "$GODOT_BIN" ] || { echo "probe: run godot/tools/bootstrap.sh first" >&2; exit 2; }

out="$(arena_qa_subdir probe)"
rm -rf "$out"
mkdir -p "$out"

"$BLENDER_BIN" -b --factory-startup --python-exit-code 1 -P "$ART3D_TOOLS/probe_build.py" -- "$out" | grep ^BLENDER
blender_ui "$ART3D_TOOLS/render_frames.py" "$out/probe.blend" "$out/sprite_" 0,40,60 >"$out/render.log" 2>&1 \
  || { tail -20 "$out/render.log" >&2; exit 1; }
grep ^BLENDER "$out/render.log"
ART3D_PROBE_DIR="$out" timeout 120 xvfb-run -a -s "-screen 0 512x512x24" "$GODOT_BIN" \
  --path "$ARENA_GODOT_PROJECT" res://probes/gltf3d_probe.tscn \
  --rendering-driver opengl3 --audio-driver Dummy --resolution 512x512 >"$out/godot.log" 2>&1 \
  || { tail -20 "$out/godot.log" >&2; exit 1; }
grep ^GLTF "$out/godot.log"
echo "probe: passed, look at $out/{sprite_0040,live3d_release}.png"
