"""The numbers behind the motion gate in art3d/README.md, for an underhand throw on the shared
skeleton. They catch faults a moving picture can hide. They never say that motion is good: that
is judged by eye, at normal speed."""

import math

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import common

SLIDE_M, BAG_M, LEAD_FRAMES = 0.003, 0.001, 2
TOUCHING_M = 0.002
NEAR_PEAK = 0.9
KNEE_JERK = 4.0  # Degrees the knee's speed may change in one frame.
SAME_FRAME = 3   # This many unrelated parts turning round on one frame reads as mechanical.
FORWARD = Vector((0, -1, 0))


def work(job, report):
    common.load(job["input"])
    rig = common.armatures()[0] if common.armatures() else None
    action = common.choose_action(rig, job["clip"] or "underhand")
    marks = {marker.name: marker.frame for marker in action.pose_markers}
    for name in ("windupPeak", "equipmentRelease"):
        if name not in marks:
            raise common.ToolError("no-marker", f"The clip has no '{name}' marker.", "Add it as a pose marker; see art3d/README.md.")
    lacking = [name for name in ("pelvis", "chest", "upper_arm.R", "palm.R", "toe.L", "toe.R") if name not in rig.pose.bones]
    if lacking:
        raise common.ToolError("other-skeleton", f"The rig has no {', '.join(lacking)}.", "These checks need the shared skeleton from `pnpm art3d throw`.")
    track = sample(rig, *common.whole_range(action))
    facts = {"clip": action.name, "markers": marks}
    for check in (feet, legs, order, release, recovery, shared_turns):
        check(track, marks, facts, report)
    if bpy.data.objects.get("preview_bag"):
        clearance(marks, facts, report)
    report.data["motion"] = facts


def sample(rig, start, end):
    """Where every bone is on every frame, and the bag if the file has one."""
    scene, frames = bpy.context.scene, []
    bag = bpy.data.objects.get("preview_bag")
    for frame in range(start, end + 1):
        scene.frame_set(frame)
        frames.append({"bones": {bone.name: (rig.matrix_world @ bone.matrix).copy() for bone in rig.pose.bones},
                       "tails": {bone.name: rig.matrix_world @ bone.tail for bone in rig.pose.bones},
                       "bag": bag.matrix_world.copy() if bag else None})
    rest = {bone.name: rig.matrix_world @ bone.matrix_local for bone in rig.data.bones}
    return {"start": start, "frames": frames, "rest": rest}


def at(track, frame):
    return track["frames"][frame - track["start"]]


def heads(track, bone):
    return [frame["bones"][bone].translation for frame in track["frames"]]


def speeds(values):
    """Per-second change, centred, for numbers or points."""
    last = len(values) - 1
    return [(values[min(i + 1, last)] - values[max(i - 1, 0)]) * common.FPS / (min(i + 1, last) - max(i - 1, 0)) for i in range(len(values))]


def feet(track, _, facts, report):
    """A point of the sole that touches the ground must stay where it landed."""
    facts["feet_mm"] = {}
    for side in (".L", ".R"):
        foot, rest = "foot" + side, track["rest"]
        heel = Vector((rest[foot].translation.x, rest[foot].translation.y + 0.045, 0))
        ball = Vector((*rest["toe" + side].translation.xy, 0))
        points = {"heel": (foot, rest[foot].inverted() @ heel), "ball": ("toe" + side, rest["toe" + side].inverted() @ ball)}
        for name, (bone, local) in points.items():
            slide, sink, landed = 0.0, 0.0, None
            for frame in track["frames"]:
                spot = frame["bones"][bone] @ local
                sink = max(sink, -spot.z)
                landed = (landed or spot.copy()) if spot.z < TOUCHING_M else None
                slide = max(slide, (spot - landed).xy.length if landed else 0)
            facts["feet_mm"][f"{name}{side}"] = {"slide": round(slide * 1000, 2), "sink": round(sink * 1000, 2)}
            if max(slide, sink) > SLIDE_M:
                report.problem("error", "foot-slides", f"The {name} of foot{side} slides {slide * 1000:.1f} mm and sinks {sink * 1000:.1f} mm while it should be planted.", "Hold its foot control still between landing and lifting.")


def legs(track, _, facts, report):
    facts["knees"] = {}
    for side in (".L", ".R"):
        bends, miss = [], 0.0
        for frame in track["frames"]:
            thigh, shin = (frame["bones"][name + side].to_3x3().col[1] for name in ("thigh", "shin"))
            bends.append(math.degrees(thigh.angle(shin)))
            goal = frame["bones"].get("mch_ankle" + side)
            miss = max(miss, (frame["tails"]["shin" + side] - goal.translation).length if goal else 0)
        jerk = max(abs(bends[i + 1] - 2 * bends[i] + bends[i - 1]) for i in range(1, len(bends) - 1))
        facts["knees"][side] = {"bend_degrees": [round(min(bends)), round(max(bends))], "sharpest_change": round(jerk, 2), "short_of_foot_mm": round(miss * 1000, 2)}
        if jerk > KNEE_JERK or min(bends) < 3:
            report.problem("error", "knee-pop", f"Knee{side} bends {min(bends):.0f} to {max(bends):.0f} degrees and changes speed by {jerk:.1f} degrees in a frame.", "Lower the body, shorten the step, or spread the change over more frames.")
        if miss > SLIDE_M:
            report.problem("error", "leg-too-short", f"Leg{side} misses its foot by {miss * 1000:.0f} mm.", "Lower the body or shorten the step.")


def heading(matrix):
    """Which way a bone's front faces, in degrees; the throwing shoulder forward is +."""
    front = matrix.to_3x3().col[2]
    return math.degrees(math.atan2(front.x, -front.y))


def order(track, marks, facts, report):
    """Force runs from the ground up: hips, chest, arm, hand."""
    top, release = marks["windupPeak"], marks["equipmentRelease"]
    pelvis = [spot.dot(FORWARD) for spot in heads(track, "pelvis")]
    hand = [spot.dot(FORWARD) for spot in heads(track, "palm.R")]
    window = range(10, release - track["start"])
    turned = {"hips": min(window, key=lambda i: pelvis[i]) + track["start"], "hand": min(window, key=lambda i: hand[i]) + track["start"]}
    down = [frame["bones"]["upper_arm.R"].to_3x3().col[1] for frame in track["frames"]]
    swing = [math.degrees(math.atan2(-way.y, -way.z)) for way in down]
    turns = {name: [heading(frame["bones"][name]) for frame in track["frames"]] for name in ("pelvis", "chest")}
    rates = {"pelvis": speeds(turns["pelvis"]), "chest": speeds(turns["chest"]), "arm": speeds(swing), "hand": [value.length for value in speeds(heads(track, "palm.R"))]}
    drive = range(top - 8 - track["start"], min(release + 15 - track["start"], len(swing)))
    peaks = {name: max(drive, key=lambda i, values=values: values[i]) + track["start"] for name, values in rates.items()}
    facts.update(reverses=turned, peak_speed_frame=peaks, turn_degrees={name: round(max(v) - min(v)) for name, v in turns.items()},
                 arm_reach_degrees=[round(min(swing)), round(max(swing))])
    if turned["hand"] - turned["hips"] < LEAD_FRAMES:
        report.problem("error", "hips-late", f"The hips reverse on frame {turned['hips']} and the hand on {turned['hand']}.", f"Start the hips forward at least {LEAD_FRAMES} frames before the hand.")
    if sorted(peaks.values()) != list(peaks.values()):
        report.problem("error", "out-of-order", f"Peak speed comes in the order {peaks}.", "It should run pelvis, chest, arm, hand.")


def release(track, marks, facts, report):
    frame = marks["equipmentRelease"]
    palm = heads(track, "palm.R")
    index = frame - track["start"]
    way = (palm[index] - palm[index - 1]) * common.FPS
    fastest = max(value.length for value in speeds(palm))
    facts["release"] = {"speed_m_s": round(way.length, 2), "upward_degrees": round(math.degrees(math.atan2(way.z, way.dot(FORWARD)))),
                        "sideways_degrees": round(math.degrees(math.atan2(way.x, way.dot(FORWARD))), 1), "share_of_peak": round(way.length / fastest, 2),
                        "height_m": round(palm[index].z, 2), "carries_m": round(carry(way, palm[index].z), 2)}
    if way.length < NEAR_PEAK * fastest:
        report.problem("error", "slow-release", f"The hand moves at {way.length:.1f} m/s at release and {fastest:.1f} at its fastest.", "Move the hand's fastest moment to the release marker.")
    if at(track, frame)["bag"]:
        bag(track, frame, facts, report)


def carry(way, height, target=0.25):
    """How far the bag would fly before it is down to board height."""
    fall = math.sqrt(max(0, way.z ** 2 + 2 * 9.81 * (height - target)))
    return way.dot(FORWARD) * (way.z + fall) / 9.81


def bag(track, frame, facts, report):
    held = [at(track, i)["bones"]["palm.R"].inverted() @ at(track, i)["bag"].translation for i in range(track["start"], frame + 1)]
    slip = max((spot - held[0]).length for spot in held)
    before, now, after = (at(track, i)["bag"].translation for i in (frame - 1, frame, frame + 1))
    jump = ((after - now) - (now - before)).length
    facts["bag"] = {"slip_mm": round(slip * 1000, 3), "speed_step_mm_per_frame": round(jump * 1000, 2)}
    if slip > BAG_M:
        report.problem("error", "bag-slips", f"The bag moves {slip * 1000:.1f} mm in the palm before release.", "Attach it to palm.R until the marker.")
    if jump > 0.01:
        report.problem("error", "bag-jumps", f"The bag's step changes by {jump * 1000:.0f} mm at release.", "Give it the palm's own speed.")


def recovery(track, _, facts, report):
    first, last = track["frames"][0]["bones"], track["frames"][-1]["bones"]
    gap = max((first[name].translation - last[name].translation).length for name in first)
    facts["end_to_start_mm"] = round(gap * 1000, 2)
    if gap > SLIDE_M:
        report.problem("error", "no-return", f"The last pose is {gap * 1000:.0f} mm away from the first.", "End in the idle pose.")


def shared_turns(track, _, facts, report):
    """Frames on which several parts of the body change direction together."""
    base = [spot.copy() for spot in heads(track, "pelvis")]
    parts = {"hips forward": [spot.y for spot in base], "hips up": [spot.z for spot in base]}
    parts.update({f"{name} turn": [heading(frame["bones"][name]) for frame in track["frames"]] for name in ("pelvis", "chest")})
    for name in ("upper_arm.R", "forearm.R", "upper_arm.L", "chest"):
        parts[f"{name} swing"] = [math.degrees(math.asin(max(-1, min(1, -frame["bones"][name].to_3x3().col[1].y)))) for frame in track["frames"]]
    found = {}
    for name, values in parts.items():
        for i in range(2, len(values) - 2):
            if (values[i] - values[i - 1]) * (values[i + 1] - values[i]) < 0:
                found.setdefault(i + track["start"], []).append(name)
    together = {frame: names for frame, names in found.items() if len(names) >= SAME_FRAME}
    facts["turns"] = {str(frame): names for frame, names in sorted(found.items())}
    for frame, names in together.items():
        report.problem("warning", "all-at-once", f"On frame {frame} these turn round together: {', '.join(names)}.", "Move some of their keys by two or more frames.")


def clearance(marks, facts, report):
    """Frames on which the held bag cuts through anything but the throwing arm."""
    bag, scene = bpy.data.objects["preview_bag"], bpy.context.scene
    bodies = [item for item in common.meshes() if item is not bag and item.vertex_groups]
    kept = {item: away_from_arm(item) for item in bodies}
    cut = []
    for frame in range(0, marks["equipmentRelease"] + 1):
        scene.frame_set(frame)
        shapes = bpy.context.evaluated_depsgraph_get()
        inside = tree(bag, None, shapes)
        if any(inside.overlap(tree(item, faces, shapes)) for item, faces in kept.items()):
            cut.append(frame)
    facts["bag_cuts_body_frames"] = cut
    if cut:
        report.problem("error", "bag-through-body", f"The bag passes through the body or clothes on frames {cut[0]} to {cut[-1]}.", "Swing the arm wider there.")


def away_from_arm(item):
    arm = {group.index for group in item.vertex_groups if group.name.endswith(".R") and not group.name.startswith(("thigh", "shin", "foot", "toe", "clavicle"))}
    ours = {vertex.index for vertex in item.data.vertices if sum(group.weight for group in vertex.groups if group.group in arm) > 0.5}
    return [polygon.index for polygon in item.data.polygons if not ours.intersection(polygon.vertices)]


def tree(item, faces, shapes):
    shape = item.evaluated_get(shapes)
    mesh = shape.to_mesh()
    points = [shape.matrix_world @ vertex.co for vertex in mesh.vertices]
    made = BVHTree.FromPolygons(points, [tuple(mesh.polygons[index].vertices) for index in (faces if faces is not None else range(len(mesh.polygons)))])
    shape.to_mesh_clear()
    return made
