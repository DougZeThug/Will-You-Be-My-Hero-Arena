"""Preview renders: stills, turnarounds and clips as transparent PNGs, plus contact sheets
and an MP4. Cycles on the CPU by default, because it needs no display and no GPU and so gives
the same picture everywhere. These judge shape, skinning and motion, not the final look."""

import math
import os

import bpy
from mathutils import Vector

import checks
import common
import pictures

# Degrees around the model from its front. It faces -Y, so its own left is +X.
VIEWS = {"front": 0, "front_left": 45, "left": 90, "back_left": 135, "back": 180, "back_right": 225, "right": 270, "front_right": 315}
MARGIN = 1.08


def prepare(job, report):
    common.load(job["input"])


def work(job, report):
    scene = bpy.context.scene
    items, rigs = common.require_meshes(), common.armatures()
    if len(rigs) > 1:
        checks.report_extra_rigs(rigs, report)
    frames, action = pick_frames(job, rigs)
    low, high = checks.bounds(items, frames[:: max(1, len(frames) // 16)])
    middle = (Vector(low) + Vector(high)) / 2
    stage(job, items, high - low)
    views = VIEWS if job["tool"] == "turnaround" else {job["view"]: VIEWS[job["view"]]}
    shots = [(name, angle, frame) for name, angle in views.items() for frame in frames]
    made = []
    for name, angle, frame in shots:
        label = f"{name}" if len(views) > 1 else f"{frame:04d}"
        path = f"{job['out']}/{'view' if len(views) > 1 else 'frame'}_{label}.png"
        shoot(scene, angle, middle, frame, path)
        report.output(path)
        made.append((path, name.replace("_", " ") if len(views) > 1 else caption(frame, action, job["step"])))
    report.data["framing"] = {"metres_tall": round(scene.camera.data.ortho_scale, 4), "pixels": job["size"],
                              "centre_gltf": [round(float(v), 5) for v in (middle[0], middle[2], -middle[1])], "frames": [frames[0], frames[-1]]}
    if len(made) > 1:
        sheet = f"{job['out']}/sheet.png"
        pictures.contact_sheet(made if len(views) > 1 else pictures.spread(made, 12, keep=lambda shot: " " in shot[1]), sheet, 4)
        report.output(sheet)
    if job["tool"] == "animate":
        movie = f"{job['out']}/preview.mp4"
        pictures.movie([path for path, _ in made], movie, job["size"], job["step"])
        report.output(movie)
        report.data["video"] = pictures.read_movie(movie, common.scene_fps() / job["step"])


def pick_frames(job, rigs):
    """The frames to draw, and the clip they come from. Stills use the bind pose unless a
    frame is named, so that a turnaround shows the model and not a moment of its motion."""
    if job["tool"] == "animate":
        if not rigs:
            raise common.ToolError("no-animation", "The file has no skeleton to animate.", "Use `turnaround` for a still model.")
        action = common.choose_action(rigs[0], job["clip"])
        start, end = common.whole_range(action)
        if job["frames"]:
            start, end = max(start, job["frames"][0]), min(end, job["frames"][1])
        if end < start:
            raise common.ToolError("empty-range", "The frame range lies outside the clip.", f"'{action.name}' runs from {common.whole_range(action)}.")
        return list(range(start, end + 1, job["step"])), action
    if job["frame"] is None:
        for rig in rigs:
            rig.data.pose_position = "REST"
        return [bpy.context.scene.frame_current], None
    return [job["frame"]], common.choose_action(rigs[0], job["clip"]) if rigs else None


def caption(frame, action, step):
    """The frame number, and any marker on it. When frames are skipped, a marker that falls
    between two of them is named on the one before it, with its real frame."""
    marks = [marker for marker in action.pose_markers if frame <= marker.frame < frame + step] if action else []
    return " ".join([str(frame), *(mark.name if mark.frame == frame else f"{mark.name}@{mark.frame}" for mark in marks)])


def stage(job, items, size):
    """Our own camera and light, so that two models are always judged under the same ones."""
    scene = bpy.context.scene
    for item in scene.objects:
        if item not in items and item.type != "ARMATURE":
            item.hide_render = True
    camera = bpy.data.objects.new("preview_camera", bpy.data.cameras.new("preview_camera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = MARGIN * float(max(size[2], math.hypot(size[0], size[1])))
    camera.data.clip_end = 1000 * camera.data.ortho_scale
    scene.collection.objects.link(camera)
    scene.camera = camera
    # The light rides on the camera: each view of a turnaround is then lit alike.
    sun = bpy.data.objects.new("preview_sun", bpy.data.lights.new("preview_sun", "SUN"))
    sun.data.energy, sun.data.angle, sun.parent = 2.5, 0.35, camera
    sun.rotation_euler = (math.radians(-35), math.radians(-25), 0)
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("preview_world")
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.45
    render = scene.render
    render.resolution_x = render.resolution_y = job["size"]
    render.resolution_percentage, render.film_transparent, render.use_freestyle = 100, True, False
    render.use_compositing = render.use_sequencer = False
    render.image_settings.media_type, render.image_settings.file_format, render.image_settings.color_mode = "IMAGE", "PNG", "RGBA"
    scene.view_settings.view_transform, scene.view_settings.look = "Standard", "None"
    scene.view_settings.exposure, scene.view_settings.gamma = 0, 1
    if job["look"] != "source":
        for layer in scene.view_layers:
            layer.material_override = override(job["look"])
    engine(job["engine"], job["samples"])


def override(look):
    """`clay` shows form without colour; `silhouette` is the black shape the motion gate asks for."""
    made = bpy.data.materials.new(f"preview_{look}")
    tree = made.node_tree
    if look == "clay":
        tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.62, 0.55, 0.48, 1)
        tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1
        return made
    black = tree.nodes.new("ShaderNodeEmission")
    black.inputs["Color"].default_value = (0, 0, 0, 1)
    tree.links.new(black.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
    return made


def engine(name, samples):
    scene = bpy.context.scene
    if name == "eevee":
        scene.render.engine = "BLENDER_EEVEE"
        scene.eevee.taa_render_samples = samples
        return
    scene.render.engine = "CYCLES"
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = "CPU", samples, True
    scene.cycles.seed, scene.cycles.use_animated_seed = 0, False
    scene.cycles.max_bounces = 2
    scene.render.use_persistent_data = True


def shoot(scene, angle, middle, frame, path):
    scene.frame_set(frame)
    turn = math.radians(angle)
    distance = 10 * scene.camera.data.ortho_scale
    scene.camera.location = middle + Vector((math.sin(turn), -math.cos(turn), 0)) * distance
    scene.camera.rotation_euler = (math.pi / 2, 0, turn)
    if os.path.exists(path):
        os.remove(path)  # A stale picture must not pass for a new one.
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)

