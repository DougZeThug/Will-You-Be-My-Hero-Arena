"""Render chosen frames of a .blend with its own camera and settings to transparent PNGs.

    . art3d/tools/env.sh
    blender_ui art3d/tools/render_frames.py <file.blend> <absolute output prefix> <0-59 or 0,40,60>

EEVEE needs a GL context, so this runs in Blender's UI mode under Xvfb and quits itself."""

import os
import sys
import time
import traceback

import bpy

BLEND, PREFIX, FRAMES = sys.argv[sys.argv.index("--") + 1 :]


def render():
    scene = bpy.context.scene
    started = time.time()
    first, dash, last = FRAMES.partition("-")
    frames = range(int(first), int(last) + 1) if dash else [int(frame) for frame in FRAMES.split(",")]
    for frame in frames:
        scene.frame_set(frame)
        scene.render.filepath = f"{PREFIX}{frame:04d}.png"
        if os.path.exists(scene.render.filepath):
            os.remove(scene.render.filepath)
        bpy.ops.render.render(write_still=True)
        if not os.path.exists(scene.render.filepath):
            raise RuntimeError(f"frame {frame} was not written")
    print(f"BLENDER rendered {len(frames)} frames in {time.time() - started:.1f} s", flush=True)


def main():
    status = 0
    try:
        render()
    except Exception:  # Without this a failed timer leaves Blender open until the timeout.
        traceback.print_exc()
        status = 1
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(status)


bpy.ops.wm.open_mainfile(filepath=BLEND)
bpy.app.timers.register(main, first_interval=0.1)
