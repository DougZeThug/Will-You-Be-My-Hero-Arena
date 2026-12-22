"""A temporary articulated dummy for testing these tools. It is not a character, not the M1
neutral body and not the shared rig. `broken` builds one with known faults, so that the
inspector's error reports are themselves tested."""

import math

import bpy
from mathutils import Vector

import common

HEIGHT = 1.727
# name: (parent, head, tail, radius at head, radius at tail). The dummy faces -Y, so its
# anatomical left is +X. Centre line first; the limbs are mirrored below.
CENTRE = {
    "pelvis": (None, (0, 0, 0.90), (0, 0, 1.02), 0.13, 0.12),
    "spine": ("pelvis", (0, 0, 1.02), (0, 0, 1.20), 0.118, 0.14),
    "chest": ("spine", (0, 0, 1.20), (0, 0, 1.42), 0.15, 0.12),
    "neck": ("chest", (0, 0, 1.42), (0, 0, 1.50), 0.055, 0.055),
    "head": ("neck", (0, 0, 1.50), (0, 0, HEIGHT), 0.095, 0.085),
}
LIMBS = {
    "upper_arm": ("chest", (0.19, 0, 1.39), (0.22, 0.02, 1.10), 0.05, 0.042),
    "forearm": ("upper_arm", (0.22, 0.02, 1.10), (0.24, -0.01, 0.85), 0.042, 0.03),
    "hand": ("forearm", (0.24, -0.01, 0.85), (0.245, -0.02, 0.68), 0.036, 0.03),
    "thigh": ("pelvis", (0.09, 0, 0.90), (0.10, -0.01, 0.49), 0.08, 0.058),
    "shin": ("thigh", (0.10, -0.01, 0.49), (0.10, 0.02, 0.08), 0.055, 0.04),
    "foot": ("shin", (0.10, 0.05, 0.045), (0.10, -0.15, 0.045), 0.045, 0.04),
}
SIDES, RINGS = 12, 6


def bones():
    table = dict(CENTRE)
    for name, (parent, head, tail, *radii) in LIMBS.items():
        for side, sign in ((".L", 1), (".R", -1)):
            flip = Vector((sign, 1, 1))
            table[name + side] = (parent + side if parent in LIMBS else parent, Vector(head) * flip, Vector(tail) * flip, *radii)
    return table


def build_rig(table):
    data = bpy.data.armatures.new("mannequin_rig")
    rig = bpy.data.objects.new("mannequin_rig", data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")

    def add(name, head, tail, parent, deform=True):
        bone = data.edit_bones.new(name)
        bone.head, bone.tail, bone.use_deform = head, tail, deform
        bone.parent = data.edit_bones[parent] if parent else None
        if abs(bone.vector.normalized().z) > 0.7:
            bone.align_roll((0, -1, 0))  # So that local X is the side-to-side axis of every joint.

    for name, (parent, head, tail, *_) in table.items():
        add(name, head, tail, parent)
    for side, sign in ((".L", 1), (".R", -1)):
        # A socket holds no skin, but only deform bones are exported.
        add("palm" + side, (0.245 * sign, -0.05, 0.76), (0.245 * sign, -0.10, 0.76), "hand" + side)
        ankle = table["shin" + side][2]
        add("ik_foot" + side, ankle, Vector(ankle) + Vector((0, 0, 0.1)), None, deform=False)
        # Tells the knee solver which way is forward.
        add("ik_knee" + side, (0.10 * sign, -0.6, 0.49), (0.10 * sign, -0.7, 0.49), None, deform=False)
    bpy.ops.object.mode_set(mode="POSE")
    for side in (".L", ".R"):
        solver = rig.pose.bones["shin" + side].constraints.new("IK")
        solver.target, solver.subtarget, solver.chain_count = rig, "ik_foot" + side, 2
        solver.pole_target, solver.pole_subtarget = rig, "ik_knee" + side
        solver.pole_angle = pole_angle(rig, side)
        hold = rig.pose.bones["foot" + side].constraints.new("COPY_ROTATION")
        hold.target, hold.subtarget = rig, "ik_foot" + side
        hold.target_space = hold.owner_space = "LOCAL_WITH_PARENT"
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def pole_angle(rig, side):
    """The angle that leaves the resting knee where it is."""
    thigh, shin = rig.data.bones["thigh" + side], rig.data.bones["shin" + side]
    chain = shin.tail_local - thigh.head_local
    towards = rig.data.bones["ik_knee" + side].head_local - thigh.head_local
    normal = chain.cross(towards)
    projected = normal.cross(thigh.tail_local - thigh.head_local)
    sideways = thigh.matrix_local.to_3x3().col[0]
    angle = sideways.angle(projected)
    return -angle if sideways.cross(projected).angle(thigh.tail_local - thigh.head_local) < 1 else angle


def ring_frame(axis):
    across = axis.cross(Vector((0, 1, 0)) if abs(axis.y) < 0.9 else Vector((1, 0, 0))).normalized()
    return across, axis.cross(across).normalized()


def limb_mesh(head, tail, radii):
    """A closed, rounded tube from head to tail with outward faces."""
    head, tail = Vector(head), Vector(tail)
    axis = (tail - head).normalized()
    across, up = ring_frame(axis)
    rings = [(-0.9, 0.45), (-0.5, 0.85)] + [(i / (RINGS - 1), 1) for i in range(RINGS)] + [(1.5, 0.85), (1.9, 0.45)]
    verts = []
    for along, scale in rings:
        inside = min(1, max(0, along))
        radius = radii[0] + (radii[1] - radii[0]) * inside
        overshoot = (along - inside) * radius * 0.9
        centre = head + (tail - head) * inside + axis * overshoot
        verts += [centre + (across * math.cos(a) + up * math.sin(a)) * radius * scale
                  for a in (2 * math.pi * s / SIDES for s in range(SIDES))]
    faces = [(r * SIDES + s, r * SIDES + (s + 1) % SIDES, (r + 1) * SIDES + (s + 1) % SIDES, (r + 1) * SIDES + s)
             for r in range(len(rings) - 1) for s in range(SIDES)]
    faces += [tuple(range(SIDES))[::-1], tuple(range((len(rings) - 1) * SIDES, len(rings) * SIDES))]
    return verts, faces


def checker_image():
    image = bpy.data.images.new("mannequin_checker", 64, 64)
    image.pixels = [value for y in range(64) for x in range(64)
                    for value in ((0.93, 0.88, 0.76, 1) if (x // 8 + y // 8) % 2 else (0.80, 0.70, 0.52, 1))]
    image.pack()
    return image


def material(name, colour, image=None):
    made = bpy.data.materials.new(name)
    shader = made.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = (*colour, 1)
    shader.inputs["Roughness"].default_value = 0.9
    if image:
        texture = made.node_tree.nodes.new("ShaderNodeTexImage")
        texture.image = image
        made.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    return made


def limb_weights(co, name, table):
    """Full weight mid-limb, blended with the parent over the last 5 cm at the joint."""
    parent, head, tail, *_ = table[name]
    if not parent:
        return {name: 1}
    axis = Vector(tail) - Vector(head)
    along = (co - Vector(head)).dot(axis.normalized())
    own = min(1, max(0, 0.5 + along / 0.05))
    return {name: own, parent: 1 - own}


def build_skin(rig, table):
    """One skinned object. Left limbs are blue and right limbs red, with a nose on the front,
    so a mirrored or turned model is obvious in any picture."""
    palette = [material("body", (1, 1, 1), checker_image()), material("left_blue", (0.05, 0.2, 0.7)),
               material("right_red", (0.7, 0.06, 0.05)), material("face", (0.1, 0.1, 0.1))]
    verts, faces, slots, weights = [], [], [], []

    def add(part, slot, weigh):
        base = len(verts)
        verts.extend(part[0])
        faces.extend(tuple(base + index for index in face) for face in part[1])
        slots.extend([slot] * len(part[1]))
        weights.extend(weigh(co) for co in part[0])

    for name, (_, head, tail, *radii) in table.items():
        slot = 1 if name.endswith(".L") else 2 if name.endswith(".R") else 0
        add(limb_mesh(head, tail if name != "head" else (0, 0, HEIGHT - 0.0689), radii), slot, lambda co, n=name: limb_weights(co, n, table))
    add(limb_mesh((0, -0.08, 1.60), (0, -0.13, 1.59), (0.018, 0.012)), 3, lambda _: {"head": 1})
    mesh = bpy.data.meshes.new("mannequin")
    mesh.from_pydata(verts, [], faces)
    for made in palette:
        mesh.materials.append(made)
    mesh.polygons.foreach_set("material_index", slots)
    mesh.polygons.foreach_set("use_smooth", [True] * len(faces))
    layer = mesh.uv_layers.new(name="UVMap")
    for polygon in mesh.polygons:
        for loop in polygon.loop_indices:
            co = mesh.vertices[mesh.loops[loop].vertex_index].co
            layer.data[loop].uv = (co.x * 2 + 0.5, co.z * 2)
    mesh.update()
    skin = bpy.data.objects.new("mannequin", mesh)
    bpy.context.scene.collection.objects.link(skin)
    skin.parent = rig
    skin.modifiers.new("rig", "ARMATURE").object = rig
    groups = {name: skin.vertex_groups.new(name=name) for name in table}
    for index, pairs in enumerate(weights):
        for name, weight in pairs.items():
            if weight:
                groups[name].add([index], weight, "REPLACE")
    return skin


def animate(rig):
    """A crude underhand swing at Doug's timing from art3d/README.md: enough to exercise IK
    baking, markers and the palm track. It makes no claim to be good motion."""
    keys = {  # frame: bone -> degrees about the bone's own X, Y, Z.
        0: {}, 59: {"upper_arm.R": (-62, 0, 0), "chest": (6, 24, 0), "spine": (6, 8, 0), "forearm.R": (8, 0, 0)},
        80: {"upper_arm.R": (40, 0, 0), "chest": (10, -14, 0), "spine": (10, -6, 0), "forearm.R": (12, 0, 0), "hand.R": (15, 0, 0)},
        94: {"upper_arm.R": (95, 0, 0), "chest": (4, -18, 0), "spine": (4, -8, 0), "forearm.R": (25, 0, 0)},
        128: {"upper_arm.R": (20, 0, 0), "forearm.R": (15, 0, 0)}, 156: {},
    }
    dips = {0: 0, 59: -0.05, 80: -0.08, 94: -0.03, 128: -0.01, 156: 0}
    moving = sorted({name for pose in keys.values() for name in pose})
    for frame, pose in keys.items():
        for name in moving:
            bone = rig.pose.bones[name]
            bone.rotation_mode = "XYZ"
            bone.rotation_euler = [math.radians(angle) for angle in pose.get(name, (0, 0, 0))]
            bone.keyframe_insert("rotation_euler", frame=frame)
        pelvis = rig.pose.bones["pelvis"]
        pelvis.location = (0, dips[frame], 0)  # A bone's Y runs along it, so this is up and down.
        pelvis.keyframe_insert("location", frame=frame)
    action = rig.animation_data.action
    action.name = "underhand"
    for name, frame in (("windupPeak", 59), ("equipmentRelease", 80), ("finish", 94)):
        action.pose_markers.new(name).frame = frame


def badge(rig):
    """A second mesh: half a chest plate, completed by a Mirror modifier."""
    mesh = bpy.data.meshes.new("badge")
    mesh.from_pydata([(0, -0.17, 1.27), (0.06, -0.165, 1.29), (0.05, -0.165, 1.36), (0, -0.17, 1.37)], [], [(0, 1, 2, 3)])
    mesh.uv_layers.new(name="UVMap")
    mesh.materials.append(bpy.data.materials["face"])
    plate = bpy.data.objects.new("badge", mesh)
    bpy.context.scene.collection.objects.link(plate)
    plate.parent = rig
    plate.modifiers.new("mirror", "MIRROR")
    plate.modifiers.new("rig", "ARMATURE").object = rig
    plate.vertex_groups.new(name="chest").add(range(4), 1, "REPLACE")
    return plate


def wave(rig):
    """A second clip that starts late and keys only the other arm, so that a pose leaking from
    one clip into the next would show."""
    rig.animation_data.action = None
    for frame, angle in ((10, 0), (25, 80), (40, 0)):
        for name in ("upper_arm.L", "palm.L"):
            bone = rig.pose.bones[name]
            bone.rotation_mode = "XYZ"
            bone.rotation_euler = (math.radians(angle), 0, 0)
            bone.keyframe_insert("rotation_euler", frame=frame)
    rig.animation_data.action.name = "wave"
    rig.animation_data.action.pose_markers.new("top").frame = 25
    rig.animation_data.action.use_fake_user = True  # Or Blender drops the idle clip when it saves.


def break_it(rig, skin):
    """One fault of each kind that a generated or badly exported model tends to have."""
    mesh = skin.data
    for index in range(40):  # Skin that will stay behind when the body moves.
        for group in skin.vertex_groups:
            group.remove([index])
    skin.vertex_groups.new(name="ghost_bone").add([60], 0.5, "REPLACE")
    mesh.vertices.add(3)  # Loose points.
    for vertex in list(mesh.vertices)[-3:]:
        vertex.co = (0.5, 0, 1)
    for polygon in list(mesh.polygons)[:-20]:  # Most faces point inwards.
        polygon.flip()
    picture = bpy.data.images.new("lost", 8, 8)
    picture.source, picture.filepath = "FILE", "//textures/lost.png"
    texture = mesh.materials[0].node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = picture
    rig.scale = (100, 100, 100)  # Centimetres read as metres.
    rig.location = (0, 0, 30)


def statue(rig, skin):
    """The same body without a skeleton, at a wrong size and place: how a generated mesh arrives."""
    skin.modifiers.clear()
    skin.vertex_groups.clear()
    skin.parent = None
    bpy.data.objects.remove(rig)
    skin.scale, skin.location = (1.1, 1.1, 1.1), (0.3, 0.2, -0.95)


def work(job, report):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.frame_start, scene.frame_end = common.FPS, 0, 156
    table = bones()
    rig = build_rig(table)
    skin, plate = build_skin(rig, table), badge(rig)
    animate(rig)
    wave(rig)
    common.play(rig, bpy.data.actions["underhand"])
    scene.frame_set(0)
    base = f"{job['out']}/mannequin"
    if job["broken"]:
        break_it(rig, skin)
        bpy.ops.wm.save_as_mainfile(filepath=f"{base}_broken.blend")
        report.output(f"{base}_broken.blend")
        return
    bpy.ops.wm.save_as_mainfile(filepath=f"{base}.blend")
    bpy.ops.export_scene.gltf(filepath=f"{base}.glb", export_def_bones=True, export_force_sampling=True, export_apply=True)
    bpy.ops.export_scene.fbx(filepath=f"{base}.fbx", use_armature_deform_only=True, add_leaf_bones=False,
                             path_mode="COPY", embed_textures=True, bake_anim_simplify_factor=0)
    bpy.data.objects.remove(plate)
    statue(rig, skin)
    bpy.ops.export_scene.gltf(filepath=f"{base}_unrigged.glb", export_animations=False)
    for end in (".blend", ".glb", ".fbx", "_unrigged.glb"):
        report.output(base + end)

