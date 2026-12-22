"""Export a working .blend for Godot: a .glb with only deform bones and baked motion, and
clips.json with what glTF drops. It then imports its own result and compares it with the
source, so that a silent loss is an error here and not a surprise in the engine."""

import json
import os

import bpy
from mathutils import Matrix

import checks
import common

PALMS = ("palm.L", "palm.R")
# Blender is Z up, glTF and Godot are Y up.
TO_GLTF = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
WORST_M = 0.0001


def work(job, report):
    common.load(job["input"])
    items, rigs = common.require_meshes(), common.armatures()
    if len(rigs) > 1:
        raise common.ToolError("several-skeletons", f"The file has {len(rigs)} skeletons.", "Keep one: the characters share a single skeleton.")
    if abs(common.scene_fps() - common.FPS) > 0.001:
        raise common.ToolError("frame-rate", "The scene is not at 60 fps.", "Set Output > Frame Rate to 60 and check the timing before exporting.")
    rig = rigs[0] if rigs else None
    report.data["model"] = {"placement": checks.placement(items, rigs, job["height"], report)}
    for item in items:
        checks.skin(item, rigs, report)
    if any(problem["severity"] == "error" for problem in report.data["problems"]):
        return
    facts = measure(rig, report)
    os.makedirs(job["out"], exist_ok=True)
    base = f"{job['out']}/{job['name']}"
    write_glb(f"{base}.glb", rig, job["influences"])
    report.output(f"{base}.glb")
    with open(f"{job['out']}/clips.json", "w", encoding="utf-8", newline="\n") as file:
        json.dump({"schema": "arena-clips-v1", "fps": common.FPS, "space": "glTF: metres, Y up, character faces +Z", "clips": {
            name: {key: clip[key] for key in ("duration", "markers", "palms")} for name, clip in facts["clips"].items()}}, file)
    report.output(f"{job['out']}/clips.json")
    if job["check"]:
        with open(job["check"], "w", encoding="utf-8") as file:
            json.dump(facts, file)
    compare_back(f"{base}.glb", facts, report)


def write_glb(path, rig, influences):
    if os.path.exists(path):
        os.remove(path)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_renderable=True, export_yup=True, export_def_bones=True,
        export_animations=bool(rig), export_animation_mode="ACTIONS", export_force_sampling=True, export_frame_step=1,
        export_anim_slide_to_zero=True, export_influence_nb=influences, export_all_influences=False, export_cameras=False, export_lights=False)


def measure(rig, report):
    """Every deform bone on every frame as Blender evaluates it, IK and constraints included."""
    facts = {"fps": common.FPS, "height": None, "clips": {}}
    low, high = checks.bounds(common.meshes(), [bpy.context.scene.frame_current])
    facts["size"] = [float(value) for value in high - low]
    if not rig:
        return facts
    names = [bone.name for bone in rig.data.bones if bone.use_deform]
    missing = [name for name in PALMS if name not in names]
    if missing:
        report.problem("warning", "no-palm", f"No deform bone called {' or '.join(missing)}, so nothing can be held there.", "Add the socket bone under the hand and tick Deform, or it is not exported.")
    for action in common.rig_actions(rig):
        common.play(rig, action)
        start, end = common.whole_range(action)
        poses = {name: [] for name in names}
        for frame in range(start, end + 1):
            bpy.context.scene.frame_set(frame)
            for name in names:
                poses[name].append([list(row) for row in TO_GLTF @ rig.matrix_world @ rig.pose.bones[name].matrix])
        markers = {marker.name: round((marker.frame - start) / common.FPS, 6) for marker in action.pose_markers}
        facts["clips"][action.name] = {"duration": round((end - start) / common.FPS, 6), "markers": markers, "poses": poses,
                                       "palms": {name: poses[name] for name in PALMS if name in poses}}
    silent = [name for name, clip in facts["clips"].items() if not clip["markers"]]
    if silent:
        report.problem("warning", "no-markers", f"No action markers in: {', '.join(silent)}.", "Dope Sheet > Action Editor: tick Marker > Show Pose Markers, add them and name them as in art3d/README.md. Timeline markers are not exported.")
    return facts


def compare_back(path, facts, report):
    """Joint positions only: Blender's importer turns bones when it reads glTF. Godot, which
    does not, is where rotations are checked (`verify`)."""
    common.load(path)
    rig = next(iter(common.armatures()), None)
    low, high = checks.bounds(common.meshes(), [0])
    worst = 0.0
    if facts["clips"] and not rig:
        raise common.ToolError("skeleton-lost", "The exported file has no skeleton.", "Check that the mesh has an Armature modifier and is parented to the rig.")
    for name, clip in facts["clips"].items():
        action = common.choose_action(rig, name)
        for bone, poses in clip["poses"].items():
            if bone not in rig.pose.bones:
                raise common.ToolError("bone-lost", f"Bone '{bone}' is missing from the export.", "Tick Deform on it, and on its parents.")
        if common.whole_range(action)[1] != len(next(iter(clip["poses"].values()))) - 1:
            raise common.ToolError("clip-length", f"Clip '{name}' changed length in the export.", "Put its first and last key on whole frames.")
        for frame in range(0, common.whole_range(action)[1] + 1):
            bpy.context.scene.frame_set(frame)
            for bone, poses in clip["poses"].items():
                back = TO_GLTF @ rig.matrix_world @ rig.pose.bones[bone].head.to_4d()
                worst = max(worst, max(abs(back[axis] - poses[frame][axis][3]) for axis in range(3)))
    report.data["round_trip"] = {"worst_joint_error_m": round(worst, 7), "clips": list(facts["clips"]), "size_m": [round(float(v), 4) for v in high - low]}
    if worst > WORST_M:
        report.problem("error", "motion-changed", f"A joint moved by {worst * 1000:.2f} mm in the export.", "Look for scaled bones, unapplied transforms or constraints with a target outside the rig.")

