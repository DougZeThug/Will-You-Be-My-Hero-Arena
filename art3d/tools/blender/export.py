"""Export a working .blend for Godot: a .glb with only deform bones, baked motion and applied
modifiers, and clips.json with what glTF drops. Both are written to a staging folder, imported
back and compared with the source. Only a result that passes replaces the previous export."""

import json
import os
import shutil

import bpy
from mathutils import Matrix

import checks
import common

PALMS = ("palm.L", "palm.R")
# Blender is Z up, glTF and Godot are Y up.
TO_GLTF = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
WORST_M, WORST_TURN = 0.0001, 0.0005  # Turn is the distance between unit axes: 0.03 degrees.


def work(job, report):
    common.load(job["input"])
    for prop in [item for item in bpy.data.objects if item.name.startswith("preview_")]:
        bpy.data.objects.remove(prop)  # A bag to judge a throw by belongs to the game, not the body.
    items, rigs = common.require_meshes(), common.armatures()
    if len(rigs) > 1:
        raise common.ToolError("several-skeletons", f"The file has {len(rigs)} skeletons.", "Keep one: the characters share a single skeleton.")
    if abs(common.scene_fps() - common.FPS) > 0.001:
        raise common.ToolError("frame-rate", "The scene is not at 60 fps.", "Set Output > Frame Rate to 60 and check the timing before exporting.")
    rig = rigs[0] if rigs else None
    report.data["model"] = checks.examine(items, rigs, job, report)
    changing = [item for item in items if checks.shape_modifiers(item)]
    for item in changing:
        if item.data.shape_keys:
            report.problem("error", "modifier-and-shape-keys", f"{item.name} has shape keys and live modifiers ({', '.join(checks.shape_modifiers(item))}); glTF cannot keep both.", "Apply the modifiers, or remove the shape keys.")
    if failed(report):
        return
    staging = f"{os.path.dirname(job['report'])}/staging"
    shutil.rmtree(staging, ignore_errors=True)
    os.makedirs(staging)
    facts = {"fps": common.FPS, "body": body(items, rigs), "clips": measure(rig, report)}
    files = {f"{staging}/{job['name']}.glb": f"{job['out']}/model/{job['name']}.glb", f"{staging}/clips.json": f"{job['out']}/clips.json"}
    glb, clips = files
    write_glb(glb, rig, job["influences"], bool(changing))
    with open(clips, "w", encoding="utf-8", newline="\n") as file:
        json.dump({"schema": "arena-clips-v1", "fps": common.FPS, "space": "glTF: metres, Y up, character faces +Z", "clips": {
            name: {key: clip[key] for key in ("duration", "markers", "palms")} for name, clip in facts["clips"].items()}}, file)
    if job["check"]:
        with open(job["check"], "w", encoding="utf-8") as file:
            json.dump(facts, file)
    compare_back(glb, facts, report)
    if failed(report):
        return
    for source, target in files.items():
        os.makedirs(os.path.dirname(target), exist_ok=True)
        shutil.copyfile(source, target)
        report.output(target)


def failed(report):
    return any(problem["severity"] == "error" for problem in report.data["problems"])


def write_glb(path, rig, influences, apply):
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_renderable=True, export_yup=True, export_def_bones=True, export_apply=apply,
        export_animations=bool(rig), export_animation_mode="ACTIONS", export_force_sampling=True, export_frame_step=1,
        export_anim_slide_to_zero=True, export_influence_nb=influences, export_all_influences=False, export_cameras=False, export_lights=False)


def body(items, rigs):
    """Size and triangle count in the bind pose, with modifiers applied."""
    for rig in rigs:
        rig.data.pose_position = "REST"
    low, high = checks.bounds(items)
    depsgraph, triangles = bpy.context.evaluated_depsgraph_get(), 0
    for item in items:
        shape = item.evaluated_get(depsgraph)
        mesh = shape.to_mesh()
        triangles += sum(len(polygon.vertices) - 2 for polygon in mesh.polygons)
        shape.to_mesh_clear()
    for rig in rigs:
        rig.data.pose_position = "POSE"
    return {"size_m": [round(float(value), 5) for value in high - low], "triangles": triangles}


def measure(rig, report):
    """Every deform bone on every frame as Blender evaluates it, IK and constraints included."""
    clips = {}
    if not rig:
        return clips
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
        clips[action.name] = {"duration": round((end - start) / common.FPS, 6), "poses": poses,
                              "markers": {marker.name: round((marker.frame - start) / common.FPS, 6) for marker in action.pose_markers},
                              "palms": {name: poses[name] for name in PALMS if name in poses}}
    silent = [name for name, clip in clips.items() if not clip["markers"]]
    if silent:
        report.problem("warning", "no-markers", f"No action markers in: {', '.join(silent)}.", "Dope Sheet > Action Editor: tick Marker > Show Pose Markers, add them and name them as in art3d/README.md. Timeline markers are not exported.")
    return clips


def compare_back(path, facts, report):
    common.load(path)
    rigs = common.armatures()
    back = body(common.meshes(), rigs)
    report.data["round_trip"] = {"clips": list(facts["clips"]), **back}
    if back["triangles"] != facts["body"]["triangles"] or any(abs(a - b) > 0.0005 for a, b in zip(back["size_m"], facts["body"]["size_m"])):
        report.problem("error", "shape-changed", f"The body was {facts['body']} and came back as {back}.", "Look for a modifier, instance or hidden object that glTF cannot carry, and apply or remove it.")
    if facts["clips"] and not rigs:
        raise common.ToolError("skeleton-lost", "The exported file has no skeleton.", "Check that the mesh has an Armature modifier and is parented to the rig.")
    worst = [0.0, 0.0]
    for name, clip in facts["clips"].items():
        found = compare_clip(rigs[0], name, clip["poses"])
        worst = [max(pair) for pair in zip(worst, found)]
    report.data["round_trip"].update(worst_joint_error_m=round(worst[0], 7), worst_turn_error=round(worst[1], 7))
    if worst[0] > WORST_M or worst[1] > WORST_TURN:
        report.problem("error", "motion-changed", f"The export moved a joint by {worst[0] * 1000:.2f} mm or turned one by {worst[1] * 57.3:.2f} degrees.",
                       "Look for scaled bones, unapplied transforms or constraints with a target outside the rig.")


def compare_clip(rig, name, poses):
    """Largest joint distance, and largest difference in rotation since the first frame. It has
    to be since the first frame: Blender's importer gives glTF bones other resting axes."""
    action, last = common.choose_action(rig, name), len(next(iter(poses.values()))) - 1
    lost = [bone for bone in poses if bone not in rig.pose.bones]
    if lost:
        raise common.ToolError("bone-lost", f"Missing from the export: {', '.join(lost)}.", "Tick Deform on them, and on their parents.")
    if common.whole_range(action) != (0, last):
        raise common.ToolError("clip-length", f"Clip '{name}' came back as frames {common.whole_range(action)}, not 0 to {last}.", "Put its first and last key on whole frames.")
    first, distance, turn = {}, 0.0, 0.0
    for frame in range(last + 1):
        bpy.context.scene.frame_set(frame)
        for bone, rows in poses.items():
            here, there = TO_GLTF @ rig.matrix_world @ rig.pose.bones[bone].matrix, Matrix(rows[frame])
            distance = max(distance, (here.translation - there.translation).length)
            turned = [pose.to_3x3().normalized() for pose in (here, there)]
            if frame == 0:
                first[bone] = [pose.transposed() for pose in turned]
            a, b = (pose @ start for pose, start in zip(turned, first[bone]))
            turn = max(turn, *((a.col[axis] - b.col[axis]).length for axis in range(3)))
    return distance, turn
