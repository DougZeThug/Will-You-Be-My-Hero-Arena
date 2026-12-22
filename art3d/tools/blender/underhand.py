"""Milestone M1: Doug's cornhole throw on the neutral body, and the bag that shows it.

The table below is the animation. Each channel has its own few keys, so no two parts of the
body start or stop together by accident. Timing follows Doug's markers in art3d/README.md.
Body angles were staged from the filmed throw in motion-reference/cornhole/: it gives the torso
pitch, the arm's reach back and forward and the tempo. Turn, twist, footwork and the free arm
are authored. This is not motion capture."""

import math
import os

import bpy
from mathutils import Matrix, Quaternion, Vector

import common
import neutral

MARKERS = {"anticipate": 5, "windup": 28, "windupPeak": 59, "equipmentRelease": 80, "finish": 94, "holdEnd": 128}
RELEASE, END = MARKERS["equipmentRelease"], 156
GRAVITY = 9.81

# Degrees and centimetres. Pitch: forward is +. Turn: the throwing shoulder forward is +.
# Swing: straight down is 0, forward is +, measured from the chest. Spread: away from the body.
CHANNELS = {
    # Weight: settle back over the right foot, drive onto the left, coast, come home last.
    "body_forward": {0: 0, 13: 1.8, 34: -5, 50: -7.5, 60: -2, 72: 11, 80: 16.5, 92: 20.5, 103: 21.5, 114: 19.5, 126: 9, 135: -2, 142: -4.5, 150: -1, 156: 0},
    "body_up": {0: -4.5, 12: -3.2, 27: -6, 40: -7.5, 54: -8.5, 62: -8.5, 70: -11.5, 80: -7, 92: -3.2, 104: -3, 119: -5, 134: -6.5, 148: -4.4, 156: -4.5},
    "body_left": {0: 0, 16: -1, 41: -7.5, 53: -7.5, 64: -2, 77: 5, 90: 6, 111: 5.5, 133: -6, 144: -4, 156: 0},
    "body_turn": {0: -4, 16: -3, 34: -9, 51: -16, 66: -8, 78: 1, 95: 9, 116: 7, 138: -6, 156: -4},
    "body_pitch": {0: 3, 16: 1, 40: 7, 60: 10, 74: 12, 88: 8, 101: 4, 124: 4, 137: 6, 147: 4, 156: 3},
    "body_lean": {0: 0, 40: -2, 60: -2, 82: 2, 100: 2, 135: 0, 156: 0},
    # Spine: folds with the swing back, turns through after the hips, straightens behind the arm.
    "spine_pitch": {0: 2, 15: -3, 42: 9, 62: 14, 76: 18, 88: 10, 99: 4, 112: 3, 128: 6, 145: 3, 156: 2},
    "chest_turn": {0: -3, 18: 2, 38: -9, 56: -16, 62: -15, 71: -6, 84: 3, 100: 8, 120: 5, 142: -5, 156: -3},
    "chest_lean": {0: 0, 24: 1, 56: -3, 79: -4, 99: 1, 130: 1, 156: 0},
    # Throwing arm.
    "clavicle_R_reach": {0: 0, 16: 3, 57: -10, 72: -4, 86: 8, 100: 11, 126: 8, 150: 0, 156: 0},
    "clavicle_R_lift": {0: 0, 57: 5, 74: -2, 92: 9, 104: 11, 130: 5, 156: 0},
    "arm_R_swing": {0: 6, 5: 7, 17: 24, 28: 13, 42: -21, 52: -42, 59: -48, 66: -43, 73: -11, 77: 24, 80: 60, 83: 90, 88: 104, 94: 107, 105: 101, 118: 96, 127: 78, 137: 34, 147: 9, 156: 6},
    "arm_R_spread": {0: 2, 17: 0, 32: 0, 42: 12, 58: 22, 66: 20, 73: 14, 80: 16, 86: 27, 98: 31, 120: 23, 134: 12, 146: 5, 156: 2},
    "arm_R_twist": {0: 2, 30: 4, 59: 20, 80: 24, 100: 12, 126: 6, 156: 2},
    "elbow_R": {0: 66, 8: 67, 19: 74, 32: 46, 46: 12, 58: 7, 68: 9, 76: 12, 82: 12, 92: 11, 107: 19, 120: 21, 129: 24, 138: 34, 148: 54, 156: 66},
    "wrist_R": {0: 14, 18: 16, 40: 4, 57: -12, 70: -24, 77: -17, 81: -4, 85: 3, 95: 11, 113: 4, 130: 2, 146: 14, 156: 14},
    "forearm_R_turn": {0: 80, 20: 80, 45: 68, 59: 62, 80: 62, 97: 44, 126: 40, 145: 74, 156: 80},
    "grip_R": {0: 5, 60: 5, 78: 5, 83: -5, 100: 3, 125: 14, 146: 9, 156: 5},
    "thumb_R": {0: 28, 60: 33, 77: 33, 82: 2, 100: 0, 125: 8, 146: 26, 156: 28},
    # Free arm: balances the throwing arm, a little late.
    "clavicle_L_reach": {0: 0, 58: 8, 88: -9, 126: -6, 156: 0},
    "clavicle_L_lift": {0: 0, 60: 3, 92: 4, 130: 2, 156: 0},
    "arm_L_swing": {0: 4, 14: 0, 40: 24, 60: 36, 70: 28, 84: -14, 97: -30, 109: -24, 123: -12, 139: 10, 149: 6, 156: 4},
    "arm_L_spread": {0: 9, 20: 9, 44: 17, 62: 24, 84: 26, 100: 27, 128: 20, 148: 10, 156: 9},
    "arm_L_twist": {0: 0, 60: 10, 100: -8, 156: 0},
    "elbow_L": {0: 22, 18: 20, 46: 34, 64: 40, 86: 24, 101: 18, 128: 24, 149: 26, 156: 22},
    "wrist_L": {0: 6, 50: 2, 70: 16, 92: -8, 112: 4, 156: 6},
    "forearm_L_turn": {0: 10, 60: 20, 100: 6, 156: 10},
    "grip_L": {0: 28, 60: 20, 94: 14, 130: 26, 156: 28},
    # Eyes stay on the board.
    "gaze_pitch": {0: 9, 30: 7, 60: 4, 84: 6, 100: 2, 128: 4, 156: 9},
    "gaze_turn": {0: 0, 156: 0},
    # Feet: the left steps into the throw and steps home; the right rolls up over its toes.
    "foot_L_forward": {0: 15, 44: 15, 50: 21, 58: 33, 62: 35, 132: 35, 138: 28, 144: 18, 147: 15, 156: 15},
    "foot_L_up": {0: 0, 43: 0, 51: 5.5, 58: 4, 64: 0, 129: 0, 137: 4.5, 143: 3, 149: 0, 156: 0},
    "foot_L_toes": {0: 0, 47: 0, 57: 13, 63: 12, 68: 0, 156: 0},
    "heel_L_up": {0: 0, 37: 0, 45: 20, 54: 4, 60: 0, 126: 0, 133: 18, 141: 14, 150: 0, 156: 0},
    "heel_R_up": {0: 0, 66: 0, 80: 26, 94: 47, 107: 50, 118: 38, 130: 6, 136: 0, 156: 0},
}
PLANTED = {"foot_R_forward": -15, "foot_R_in": 6.5, "foot_L_in": 6.5, "foot_R_turn": 6, "foot_L_turn": -12}
CM, DEG = 0.01, math.radians(1)

# channel: (bone, property, axis, factor). Axes are the bones' own; see neutral.py.
DRIVES = {
    "body_forward": [("pelvis", "location", 2, CM)], "body_up": [("pelvis", "location", 1, CM)], "body_left": [("pelvis", "location", 0, CM)],
    "body_turn": [("pelvis", "rotation_euler", 1, DEG)], "body_pitch": [("pelvis", "rotation_euler", 0, DEG)], "body_lean": [("pelvis", "rotation_euler", 2, -DEG)],
    "spine_pitch": [("spine_lower", "rotation_euler", 0, 0.35 * DEG), ("spine_upper", "rotation_euler", 0, 0.35 * DEG), ("chest", "rotation_euler", 0, 0.3 * DEG)],
    "chest_turn": [("spine_lower", "rotation_euler", 1, 0.25 * DEG), ("spine_upper", "rotation_euler", 1, 0.35 * DEG), ("chest", "rotation_euler", 1, 0.4 * DEG)],
    "chest_lean": [("spine_upper", "rotation_euler", 2, -0.5 * DEG), ("chest", "rotation_euler", 2, -0.5 * DEG)],
    "gaze_pitch": [("ctl_gaze", "rotation_euler", 0, DEG)], "gaze_turn": [("ctl_gaze", "rotation_euler", 1, DEG)],
}


def side_drives(side, sign):
    """`sign` is 1 on the right, where lift, spread and twist turn the other way than on the left."""
    fingers = [name for name in neutral.FINGERS if name != "thumb"]
    return {
        f"clavicle_{side}_reach": [(f"clavicle.{side}", "rotation_euler", 0, DEG)],
        f"clavicle_{side}_lift": [(f"clavicle.{side}", "rotation_euler", 2, -sign * DEG)],
        f"arm_{side}_swing": [(f"ctl_arm.{side}", "rotation_euler", 0, DEG)],
        f"arm_{side}_spread": [(f"ctl_arm.{side}", "rotation_euler", 2, -sign * DEG)],
        f"arm_{side}_twist": [(f"ctl_arm.{side}", "rotation_euler", 1, sign * DEG)],
        f"elbow_{side}": [(f"forearm.{side}", "rotation_euler", 0, DEG)],
        f"wrist_{side}": [(f"hand.{side}", "rotation_euler", 0, DEG)],
        f"forearm_{side}_turn": [(f"hand.{side}", "rotation_euler", 1, sign * DEG), (f"forearm_twist.{side}", "rotation_euler", 1, 0.6 * sign * DEG)],
        f"grip_{side}": [(f"{name}_{joint}.{side}", "rotation_euler", 0, DEG * share) for name in fingers for joint, share in ((1, 1), (2, 1.1), (3, 0.6))],
        f"thumb_{side}": [(f"thumb_{joint}.{side}", "rotation_euler", 0, DEG * share) for joint, share in ((1, 0.6), (2, 0.8), (3, 0.8))],
        f"foot_{side}_forward": [(f"ctl_foot.{side}", "location", 1, CM)],
        f"foot_{side}_up": [(f"ctl_foot.{side}", "location", 2, CM)],
        f"foot_{side}_in": [(f"ctl_foot.{side}", "location", 0, -sign * CM)],
        f"foot_{side}_toes": [(f"ctl_foot.{side}", "rotation_euler", 0, DEG)],
        f"foot_{side}_turn": [(f"ctl_foot.{side}", "rotation_euler", 2, DEG)],
        f"heel_{side}_up": [(f"ctl_heel.{side}", "rotation_euler", 0, -DEG)],
    }


def animate(rig):
    drives = {**DRIVES, **side_drives("R", 1), **side_drives("L", -1)}
    for channel, keys in {**CHANNELS, **{name: {0: value} for name, value in PLANTED.items()}}.items():
        for bone, prop, axis, factor in drives[channel]:
            pose = rig.pose.bones[bone]
            for frame, value in keys.items():
                getattr(pose, prop)[axis] = value * factor
                pose.keyframe_insert(prop, index=axis, frame=frame, group=channel)
    action = rig.animation_data.action
    action.name, action.use_fake_user = "underhand", True
    for curve in common.curves(action):
        for key in curve.keyframe_points:
            key.interpolation, key.handle_left_type, key.handle_right_type = "BEZIER", "AUTO_CLAMPED", "AUTO_CLAMPED"
        curve.update()
    for name, frame in MARKERS.items():
        action.pose_markers.new(name).frame = frame
    return action


def make_bag(rig):
    """A 6-inch bag. It rides the palm to the release and then flies with the speed the palm
    had, so a bad release shows. A preview prop: hidden from the export, which carries only
    the palm's path."""
    bpy.ops.mesh.primitive_cube_add(size=1)
    bag = bpy.context.object
    bag.name = bag.data.name = "preview_bag"
    bag.data.transform(Matrix.Diagonal((0.15, 0.15, 0.032, 1)))
    soft = bag.modifiers.new("soft", "SUBSURF")
    soft.levels = soft.render_levels = 3
    soft.subdivision_type = "CATMULL_CLARK"
    bag.data.edges.foreach_set("select", [False] * len(bag.data.edges))
    crease = bag.data.attributes.new("crease_edge", "FLOAT", "EDGE")
    crease.data.foreach_set("value", [0.55] * len(bag.data.edges))
    bag.data.materials.append(bag_material())
    bag.data.polygons.foreach_set("use_smooth", [True] * len(bag.data.polygons))
    fly(rig, bag)
    return bag


def bag_material():
    made = bpy.data.materials.new("bag")
    shader = made.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value, shader.inputs["Roughness"].default_value = (0.60, 0.07, 0.05, 1), 1
    return made


SEAT = Matrix.Translation((0, 0.028, 0.020))  # Its middle, from the palm socket.


def fly(rig, bag):
    scene = bpy.context.scene
    held = []
    for frame in range(RELEASE + 1):
        scene.frame_set(frame)
        held.append(rig.matrix_world @ rig.pose.bones["palm.R"].matrix @ SEAT)
    speed = (held[-1].translation - held[-2].translation) * common.FPS
    turn = held[-1].to_quaternion() @ held[-2].to_quaternion().inverted()
    axis, angle = turn.to_axis_angle()
    angle = (angle + math.pi) % (2 * math.pi) - math.pi
    bag.rotation_mode = "QUATERNION"
    facing = held[-1].to_quaternion()
    for frame in range(END + 1):
        spot = held[min(frame, RELEASE)].translation.copy()
        if frame > RELEASE:
            time = (frame - RELEASE) / common.FPS
            spot += speed * time + Vector((0, 0, -GRAVITY / 2 * time * time))
            facing = Quaternion(axis, angle * 0.72 ** (frame - RELEASE)) @ facing  # Air flattens the tumble.
        bag.location = spot
        bag.rotation_quaternion = facing if frame > RELEASE else held[frame].to_quaternion()
        bag.keyframe_insert("location", frame=frame)
        bag.keyframe_insert("rotation_quaternion", frame=frame)
    for curve in common.curves(bag.animation_data.action):
        for key in curve.keyframe_points:
            key.interpolation = "LINEAR"
    bag.animation_data.action.name = "preview_bag_flight"


FAULT = {"foot_R_forward": {0: -15, 156: -13}, "body_forward": {0: 0, 62: -7, 80: 14, 156: 0}}


def work(job, report):
    """`fault` plants a sliding foot and late hips, so that the motion checks are tested too."""
    if os.path.exists(job["blend"]) and not job["replace"]:
        raise common.ToolError("blend-exists", f"{job['blend']} exists and may hold edits made by hand.", "Add --replace to rebuild it from underhand.py, or choose another --blend.")
    if job.get("fault"):
        PLANTED.pop("foot_R_forward")
        CHANNELS.update(FAULT)
    rig, _ = neutral.build(job["folder"])
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 0, END
    animate(rig)
    make_bag(rig)
    scene.frame_set(0)
    os.makedirs(os.path.dirname(job["blend"]), exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0  # No .blend1 beside it.
    bpy.ops.wm.save_as_mainfile(filepath=job["blend"], compress=True)
    report.output(job["blend"])
