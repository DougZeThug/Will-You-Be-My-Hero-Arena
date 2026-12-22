"""The neutral 5'8" body and the shared skeleton. Every character that comes later uses these
bone names, this hierarchy and these resting axes; only bone lengths may differ.

Deform bones: local Y runs along the bone and local Z points forward (out of the palm on hands
and fingers), so +X always bends forward or closes. Controls start with `ctl_`, helpers with
`mch_`; neither is exported."""

import math

import bpy
from mathutils import Matrix, Vector

import common

SOURCE = "source/cc0_body_male.blend"
HEIGHT = 1.727
FORWARD = Vector((0, -1, 0))

# Joint centres on the source mesh, in its own metres: (parent, head, tail). Right side only;
# the left is mirrored. Measured from cross-sections of the mesh, not from an anatomy table.
CENTRE = {
    "pelvis": (None, (0, 0.015, 0.90), (0, 0.015, 1.00)),
    "spine_lower": ("pelvis", (0, 0.015, 1.00), (0, 0.015, 1.12)),
    "spine_upper": ("spine_lower", (0, 0.015, 1.12), (0, 0.015, 1.26)),
    "chest": ("spine_upper", (0, 0.015, 1.26), (0, 0.015, 1.42)),
    "neck": ("chest", (0, 0.015, 1.42), (0, -0.005, 1.505)),
    "head": ("neck", (0, -0.005, 1.505), (0, -0.005, 1.68)),
}
SIDE = {
    "clavicle": ("chest", (-0.025, -0.02, 1.395), (-0.183, 0.012, 1.335)),
    "upper_arm": ("clavicle", (-0.183, 0.012, 1.325), (-0.297, 0.005, 1.08)),
    "forearm": ("upper_arm", (-0.297, 0.005, 1.08), (-0.374, -0.066, 0.877)),
    "hand": ("forearm", (-0.374, -0.066, 0.877), (-0.415, -0.105, 0.800)),
    "thigh": ("pelvis", (-0.092, 0.0, 0.885), (-0.137, 0.006, 0.462)),
    "shin": ("thigh", (-0.137, 0.006, 0.462), (-0.172, 0.052, 0.082)),
    "foot": ("shin", (-0.172, 0.052, 0.082), (-0.222, -0.072, 0.018)),
    "toe": ("foot", (-0.222, -0.072, 0.018), (-0.240, -0.132, 0.015)),
}
FINGERS = {  # Knuckle, two joints, tip.
    "thumb": ((-0.376, -0.100, 0.856), (-0.372, -0.132, 0.834), (-0.369, -0.156, 0.8195), (-0.370, -0.176, 0.803)),
    "index": ((-0.411, -0.129, 0.812), (-0.419, -0.148, 0.781), (-0.4203, -0.160, 0.761), (-0.416, -0.169, 0.741)),
    "middle": ((-0.416, -0.105, 0.800), (-0.430, -0.1255, 0.762), (-0.432, -0.137, 0.739), (-0.431, -0.141, 0.715)),
    "ring": ((-0.415, -0.083, 0.795), (-0.429, -0.0985, 0.757), (-0.428, -0.106, 0.7345), (-0.4235, -0.112, 0.711)),
    "pinky": ((-0.409, -0.066, 0.797), (-0.420, -0.0636, 0.761), (-0.4224, -0.0625, 0.7419), (-0.423, -0.062, 0.720)),
}
CLOTH = {"skin": (0.62, 0.44, 0.33), "shirt": (0.80, 0.79, 0.74), "shorts": (0.10, 0.15, 0.24), "shoes": (0.12, 0.12, 0.13)}


def joints(scale, floor):
    """name: (parent, head, tail) for both sides, on the ground and at full height."""
    def place(point, sign=1):
        return Vector((point[0] * sign, point[1], point[2] - floor)) * scale
    table = {name: (parent, place(head), place(tail)) for name, (parent, head, tail) in CENTRE.items()}
    for side, sign in ((".R", 1), (".L", -1)):
        for name, (parent, head, tail) in SIDE.items():
            table[name + side] = (parent + side if parent in SIDE else parent, place(head, sign), place(tail, sign))
        for name, points in FINGERS.items():
            for index in range(3):
                parent = f"{name}_{index}{side}" if index else "hand" + side
                table[f"{name}_{index + 1}{side}"] = (parent, place(points[index], sign), place(points[index + 1], sign))
    return table


def palm_normal(table, side):
    """Out of the palm, square to the fingers."""
    wrist = table["hand" + side][1]
    index, pinky = table["index_1" + side][1], table["pinky_1" + side][1]
    normal = (index - wrist).cross(pinky - wrist).normalized()
    inward = Vector((1 if side == ".R" else -1, 0, 0))
    return normal if normal.dot(inward) > 0 else -normal


def build_rig(table):
    data = bpy.data.armatures.new("arena_rig")
    rig = bpy.data.objects.new("arena_rig", data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")

    def add(name, head, tail, parent, front=FORWARD, deform=True):
        bone = data.edit_bones.new(name)
        bone.head, bone.tail, bone.use_deform = head, tail, deform
        bone.parent = data.edit_bones[parent] if parent else None
        bone.align_roll(front)

    for name, (parent, head, tail) in table.items():
        side = name[-2:]
        fingers = name.split("_")[0] in FINGERS or name.startswith("hand")
        front = palm_normal(table, side) if fingers else FORWARD
        if name.startswith("thumb"):  # A thumb closes across the palm, not into it.
            front = (palm_normal(table, side) + (table["pinky_1" + side][1] - table["index_1" + side][1]).normalized()).normalized()
        if name.startswith(("foot", "toe")):
            front = Vector((0, 0, 1))
        add(name, head, tail, parent, front)
    for side in (".R", ".L"):
        add_controls(add, table, side)
    bpy.ops.object.mode_set(mode="POSE")
    for side in (".R", ".L"):
        constrain(rig, side)
    copy_rotation(rig, "head", "ctl_gaze", 0.85)
    copy_rotation(rig, "neck", "mch_neck", 0.4)
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def add_controls(add, table, side):
    up = Vector((0, 0, 1))
    normal, (_, wrist, knuckle) = palm_normal(table, side), table["hand" + side]
    along = (knuckle - wrist).normalized()
    # On the palm's skin under the knuckles, Y along the fingers, Z out of the palm.
    seat = wrist + (knuckle - wrist) * 0.92 + normal * 0.016
    add("palm" + side, seat, seat + along * 0.05, "hand" + side, normal)
    # The forearm turns along its length: this half follows part of the hand's twist.
    _, elbow, end = table["forearm" + side]
    add("forearm_twist" + side, elbow.lerp(end, 0.5), end, "forearm" + side)
    # Hangs straight down, so that its X, Z and Y are swing, spread and twist of the arm.
    shoulder = table["upper_arm" + side][1]
    add("ctl_arm" + side, shoulder, shoulder - up * 0.25, "clavicle" + side, deform=False)
    _, ankle, ball = table["foot" + side]
    heel = Vector((ankle.x, ankle.y + 0.045, 0))
    add("ctl_foot" + side, heel, heel + FORWARD * 0.25, None, up, deform=False)
    add("ctl_heel" + side, ball, ball + FORWARD * 0.08, "ctl_foot" + side, up, deform=False)
    add("mch_ankle" + side, ankle, ball, "ctl_heel" + side, up, deform=False)
    add("mch_toe" + side, table["toe" + side][1], table["toe" + side][2], "ctl_foot" + side, up, deform=False)
    knee = table["shin" + side][1]
    add("ctl_knee" + side, knee + FORWARD * 0.6, knee + FORWARD * 0.7, "ctl_foot" + side, up, deform=False)
    if side == ".R":
        for name, bone in (("ctl_gaze", "head"), ("mch_neck", "neck")):
            _, head, tail = table[bone]
            add(name, head, tail, "ctl_gaze" if name == "mch_neck" else None, deform=False)


def copy_rotation(rig, bone, target, influence=1):
    hold = rig.pose.bones[bone].constraints.new("COPY_ROTATION")
    hold.target, hold.subtarget, hold.influence = rig, target, influence


def constrain(rig, side):
    solver = rig.pose.bones["shin" + side].constraints.new("IK")
    solver.target, solver.subtarget, solver.chain_count = rig, "mch_ankle" + side, 2
    solver.pole_target, solver.pole_subtarget = rig, "ctl_knee" + side
    solver.use_stretch, solver.pole_angle = False, pole_angle(rig, side)
    copy_rotation(rig, "foot" + side, "mch_ankle" + side)
    copy_rotation(rig, "toe" + side, "mch_toe" + side)
    copy_rotation(rig, "upper_arm" + side, "ctl_arm" + side)


def pole_angle(rig, side):
    """The angle that leaves the resting knee where it is."""
    thigh, shin = rig.data.bones["thigh" + side], rig.data.bones["shin" + side]
    chain, upper = shin.tail_local - thigh.head_local, thigh.tail_local - thigh.head_local
    projected = chain.cross(rig.data.bones["ctl_knee" + side].head_local - thigh.head_local).cross(upper)
    sideways = thigh.matrix_local.to_3x3().col[0]
    angle = sideways.angle(projected)
    return -angle if sideways.cross(projected).angle(upper) < 1 else angle


def load_body(folder):
    with bpy.data.libraries.load(f"{folder}/{SOURCE}") as (_, wanted):
        wanted.objects = ["cc0_body_male"]
    body = wanted.objects[0]
    bpy.context.scene.collection.objects.link(body)
    heights = [vertex.co.z for vertex in body.data.vertices]
    floor, scale = min(heights), HEIGHT / (max(heights) - min(heights))
    body.data.transform(Matrix.Scale(scale, 4) @ Matrix.Translation((0, 0, -floor)))
    body.name = body.data.name = "neutral_body"
    return body, scale, floor


def skin(rig, body):
    """Blender's automatic weights, cut to four bones a vertex."""
    palms = [rig.data.bones["palm" + side] for side in (".L", ".R")]
    for bone in palms:
        bone.use_deform = False  # A socket holds no skin.
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    for bone in palms:
        bone.use_deform = True
    if any(not vertex.groups for vertex in body.data.vertices):
        raise common.ToolError("no-weights", "Automatic weights failed on part of the body.", "Check that every joint lies inside the mesh.")


def share(body, vertex, prefixes):
    """How much of a vertex belongs to bones whose names start like this."""
    return sum(group.weight for group in vertex.groups if body.vertex_groups[group.group].name.startswith(prefixes))


def along(bone, point):
    axis = bone.tail_local - bone.head_local
    return (point - bone.head_local).dot(axis) / axis.length_squared


def cover(body, rig, name, belongs, trim, smooth, offset):
    """A plain garment: the skin under it, smoothed, pushed out and given an edge."""
    piece = body.copy()
    piece.data = body.data.copy()
    piece.name = piece.data.name = name
    bpy.context.scene.collection.objects.link(piece)
    keep = {vertex.index for vertex in piece.data.vertices if belongs(piece, vertex, rig.data.bones)}
    delete(piece, lambda index: index not in keep)
    delete_loose(piece)
    for index in rim_of(piece.data):
        trim(piece, piece.data.vertices[index], rig.data.bones)
    piece.data.update()
    smooth_mesh(piece, smooth)
    for vertex, normal in zip(piece.data.vertices, [vertex.normal.copy() for vertex in piece.data.vertices]):
        vertex.co += normal * offset
        vertex.co.z = max(vertex.co.z, 0.001)
    smooth_mesh(piece, 4)
    bpy.context.view_layer.objects.active = piece
    shell = piece.modifiers.new("edge", "SOLIDIFY")
    shell.thickness, shell.offset = 0.004, -1
    bpy.ops.object.modifier_move_to_index(modifier="edge", index=0)
    bpy.ops.object.modifier_apply(modifier="edge")
    piece.data.materials.clear()
    piece.data.materials.append(plain(name))
    return piece, keep


def delete(item, unwanted):
    for vertex in item.data.vertices:
        vertex.select = unwanted(vertex.index)
    for group in (item.data.edges, item.data.polygons):
        group.foreach_set("select", [False] * len(group))
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = item
    item.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.context.tool_settings.mesh_select_mode = (True, False, False)
    bpy.ops.mesh.delete(type="VERT")
    bpy.ops.object.mode_set(mode="OBJECT")


def delete_loose(item):
    used = {index for polygon in item.data.polygons for index in polygon.vertices}
    delete(item, lambda index: index not in used)


def rim_of(mesh):
    """The vertices on open edges."""
    faces = {}
    for polygon in mesh.polygons:
        for key in polygon.edge_keys:
            faces[key] = faces.get(key, 0) + 1
    return {index for key, count in faces.items() if count == 1 for index in key}


def smooth_mesh(item, rounds):
    mesh = item.data
    near = [[] for _ in mesh.vertices]
    for a, b in mesh.edge_keys:
        near[a].append(b)
        near[b].append(a)
    rim = rim_of(mesh)
    for index in rim:  # An edge is smoothed along itself, so a hem stays a hem.
        near[index] = [other for other in near[index] if other in rim]
    for _ in range(rounds):
        spots = [vertex.co.copy() for vertex in mesh.vertices]
        for vertex, others in zip(mesh.vertices, near):
            if others:
                vertex.co = spots[vertex.index].lerp(sum((spots[other] for other in others), Vector()) / len(others), 0.6)
    mesh.update()


def plain(name):
    made = bpy.data.materials.new(name)
    shader = made.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*CLOTH[name], 1)
    shader.inputs["Roughness"].default_value = 1
    return made


SLEEVE = 0.62  # Of the way down the upper arm.


def in_shirt(item, vertex, bones):
    side = ".L" if vertex.co.x > 0 else ".R"
    if vertex.co.z < 0.90 or share(item, vertex, ("forearm", "hand")) > 0.4:
        return False
    if share(item, vertex, ("upper_arm",)) > 0.5 and along(bones["upper_arm" + side], vertex.co) > SLEEVE:
        return False
    collar = 1.475 - 0.35 * max(0, -vertex.co.y - 0.02)
    return vertex.co.z < collar and share(item, vertex, ("spine", "chest", "clavicle", "upper_arm", "pelvis", "thigh", "neck")) > 0.6


def in_shorts(item, vertex, bones):
    side = ".L" if vertex.co.x > 0 else ".R"
    return vertex.co.z < 1.0 and along(bones["thigh" + side], vertex.co) < 0.78 and share(item, vertex, ("pelvis", "thigh", "spine_lower", "spine_upper")) > 0.6


def trim_shirt(item, vertex, bones):
    """Straight hems: move an edge point onto the plane where its hem should be."""
    if share(item, vertex, ("upper_arm",)) > 0.5:
        bone = bones["upper_arm" + (".L" if vertex.co.x > 0 else ".R")]
        vertex.co += (SLEEVE + 0.03 - along(bone, vertex.co)) * (bone.tail_local - bone.head_local)
    elif vertex.co.z < 1.1:
        vertex.co.z = 0.895


def trim_shorts(_, vertex, __):
    vertex.co.z = 0.985 if vertex.co.z > 0.8 else 0.555


def trim_shoes(_, vertex, __):
    vertex.co.z = 0.095


def in_shoes(_, vertex, bones):
    return vertex.co.z < 0.095


def dress(rig, body):
    hidden, pieces = set(), []
    for name, *how in (("shorts", in_shorts, trim_shorts, 14, 0.014), ("shirt", in_shirt, trim_shirt, 12, 0.022), ("shoes", in_shoes, trim_shoes, 25, 0.016)):
        piece, covered = cover(body, rig, name, *how)
        pieces.append(piece)
        hidden |= covered
    body.data.materials.append(plain("skin"))
    edges = [set() for _ in body.data.vertices]
    for a, b in body.data.edge_keys:
        edges[a].add(b)
        edges[b].add(a)
    # Skin well under the cloth is removed; two rows stay, so that no gap opens at a hem.
    for _ in range(2):
        hidden = {index for index in hidden if edges[index] <= hidden}
    delete(body, lambda index: index in hidden)
    delete_loose(body)
    for item in [body, *pieces]:
        item.data.polygons.foreach_set("use_smooth", [True] * len(item.data.polygons))
    bpy.ops.object.select_all(action="DESELECT")
    for item in [*pieces, body]:
        item.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()


def build(folder):
    """An empty 60 fps scene with the rigged, dressed neutral body in its resting A-pose."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = common.FPS
    body, scale, floor = load_body(folder)
    rig = build_rig(joints(scale, floor))
    skin(rig, body)
    dress(rig, body)
    order(rig)
    return rig, body


def order(rig):
    """Euler orders that keep each channel meaning one thing."""
    for bone in rig.pose.bones:
        bone.rotation_mode = "YXZ"
        if bone.name.startswith("ctl_arm"):
            bone.rotation_mode = "YZX"  # Twist, then spread, then swing.
        elif bone.name.startswith("hand"):
            bone.rotation_mode = "XZY"  # Bend at the wrist, then the forearm turns it.


def degrees(*angles):
    return [math.radians(angle) for angle in angles]
