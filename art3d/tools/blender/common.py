"""Shared by every Blender-side script here: the job file, the report, and model loading.

art3d.mjs starts Blender with `-P <script> -- <job.json>`. A script reads its options from the
job and always leaves a report behind, so a failure reaches the caller as a code, a message
and a fix instead of a lost traceback."""

import json
import os
import sys
import time
import traceback

import bpy

FPS = 60


class ToolError(Exception):
    """An expected failure. `fix` tells the reader what to do next."""

    def __init__(self, code, message, fix):
        super().__init__(message)
        self.code, self.message, self.fix = code, message, fix


class Report:
    def __init__(self, job):
        self.data = {"tool": job["tool"], "input": job.get("input"), "blender": bpy.app.version_string,
                     "problems": [], "outputs": []}

    def problem(self, severity, code, message, fix):
        self.data["problems"].append({"severity": severity, "code": code, "message": message, "fix": fix})

    def output(self, path):
        if not os.path.isfile(path) or not os.path.getsize(path):
            raise ToolError("output-missing", f"Blender did not write {path}", "Read blender.log beside the report.")
        self.data["outputs"].append(path)


MODULES = {"mannequin": "mannequin", "inspect": "model", "import": "model", "compare": "pictures", "export": "export",
           "throw": "underhand", "motion": "gate", "render": "render", "turnaround": "render", "animate": "render"}


def run(import_module):
    """Call prepare(job, report) if the module has one, then call work(job, report) of the tool's module. In UI mode (EEVEE
    without a display) work must wait for a window, so it runs from a timer; a failed timer
    must still quit."""
    with open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8") as file:
        job = json.load(file)
    report, started = Report(job), time.time()

    def finish():
        report.data["seconds"] = round(time.time() - started, 1)
        with open(job["report"], "w", encoding="utf-8") as file:
            json.dump(report.data, file, indent=1)

    def guarded(step):
        try:
            step(job, report)
            return True
        except ToolError as error:
            report.problem("error", error.code, error.message, error.fix)
        except Exception as error:  # The report is the only thing the caller sees.
            traceback.print_exc()
            report.problem("error", "internal-error", f"{type(error).__name__}: {error}", "Read blender.log beside the report.")
        finish()
        return False

    def quit_now():
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(0)

    module = import_module(MODULES[job["tool"]])
    if hasattr(module, "prepare") and not guarded(module.prepare):
        quit_now()

    def complete():
        if guarded(module.work):
            finish()
        quit_now()

    if bpy.app.background:
        complete()
    bpy.app.timers.register(complete, first_interval=0.1)


def load(path):
    """Open a .blend, or import a .glb/.gltf/.fbx into an empty 60 fps scene."""
    kind = os.path.splitext(path)[1].lower()
    try:
        if kind == ".blend":
            bpy.ops.wm.open_mainfile(filepath=path, load_ui=False)
            return
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.scene.render.fps = FPS  # Importers turn seconds into frames at this rate.
        if kind == ".fbx":
            bpy.ops.wm.fbx_import(filepath=path, anim_offset=0)  # Its default of 1 shifts every key.
            retime()
        else:
            # The default draws bones with a helper mesh, which would be inspected and rendered.
            bpy.ops.import_scene.gltf(filepath=path, disable_bone_shape=True)
    except RuntimeError as error:
        raise ToolError("import-failed", f"Blender could not read the file: {str(error).strip()}",
                        "Download or export it again. If it opens elsewhere, try the other format (.glb or .fbx).") from error


def scene_fps():
    return bpy.context.scene.render.fps / bpy.context.scene.render.fps_base


def retime():
    """FBX import sets the scene to the file's own rate, often 30. Move the keys so that the
    same motion takes the same time at 60 fps."""
    ratio = FPS / scene_fps()
    for action in bpy.data.actions:
        for curve in curves(action):
            for key in curve.keyframe_points:
                for point in (key.co, key.handle_left, key.handle_right):
                    point.x *= ratio
            curve.update()
    bpy.context.scene.render.fps, bpy.context.scene.render.fps_base = FPS, 1


def curves(action):
    return [curve for layer in action.layers for strip in layer.strips for bag in strip.channelbags for curve in bag.fcurves]


def meshes():
    return [item for item in bpy.context.scene.objects if item.type == "MESH" and not item.hide_render]


def require_meshes():
    found = meshes()
    if not found:
        raise ToolError("no-mesh", "The file has no visible mesh.", "Export the character mesh, not only the skeleton or animation.")
    return found


def armatures():
    return [item for item in bpy.context.scene.objects if item.type == "ARMATURE"]


def play(rig, action):
    """Make one action the rig's only pose source. Actions hold slots since Blender 4.4."""
    for bone in rig.pose.bones:  # A bone this clip does not key would keep the last clip's pose.
        bone.matrix_basis.identity()
    data = rig.animation_data_create()
    data.action = action
    if data.action_slot is None and data.action_suitable_slots:
        data.action_slot = data.action_suitable_slots[0]


def rig_actions(rig):
    """The actions that move this rig's bones, by name."""
    def moves_bones(action):
        return any(curve.data_path.startswith("pose.bones") for curve in curves(action))
    return sorted((action for action in bpy.data.actions if moves_bones(action)), key=lambda action: action.name) if rig else []


def choose_action(rig, name):
    found = rig_actions(rig)
    if not found:
        raise ToolError("no-animation", "The file has no skeletal animation.", "Animate the rig, or use `turnaround` for a still model.")
    match = next((action for action in found if action.name == name), None) if name else found[0]
    if not match:
        raise ToolError("unknown-clip", f"There is no clip called '{name}'.", f"Use one of: {', '.join(a.name for a in found)}")
    play(rig, match)
    return match


def whole_range(action):
    start, end = action.frame_range
    return round(start), round(end)
