"""Toolchain probe, Blender side. Builds a synthetic skinned arm (not a character) and
saves probe.blend, probe.glb and a JSON sidecar holding the release marker and every bone
matrix Blender evaluated, on whole and half frames. render_frames.py then renders the same action as sprites."""

import json
import math
import sys

import bpy

OUT = sys.argv[sys.argv.index("--") + 1]
FPS, LAST, RELEASE = 60, 60, 40
BONES = [("upper_arm.R", 0.0, 0.3), ("forearm.R", 0.3, 0.6), ("hand.R", 0.6, 0.7)]


def build_arm():
    data = bpy.data.armatures.new("rig")
    rig = bpy.data.objects.new("rig", data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    parent = None
    for name, start, end in BONES:
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = (start, 0, 1), (end, 0, 1)
        bone.parent, bone.use_connect = parent, parent is not None
        parent = bone
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def build_skin(rig):
    rings, sides, length = 29, 16, 0.7
    verts = [
        (length * r / (rings - 1), 0.05 * math.cos(a), 1 + 0.05 * math.sin(a))
        for r in range(rings)
        for a in (2 * math.pi * s / sides for s in range(sides))
    ]
    faces = [
        (r * sides + s, r * sides + (s + 1) % sides, (r + 1) * sides + (s + 1) % sides, (r + 1) * sides + s)
        for r in range(rings - 1)
        for s in range(sides)
    ]
    faces += [tuple(range(sides))[::-1], tuple(range((rings - 1) * sides, rings * sides))]
    mesh = bpy.data.meshes.new("skin")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    skin = bpy.data.objects.new("skin", mesh)
    bpy.context.scene.collection.objects.link(skin)
    skin.parent = rig
    skin.modifiers.new("rig", "ARMATURE").object = rig
    for name, start, end in BONES:
        group = skin.vertex_groups.new(name=name)
        for vertex in mesh.vertices:
            # 6 cm linear blend centred on each joint.
            weight = min(1, max(0, (vertex.co.x - start) / 0.06 + 0.5)) if start else 1
            weight *= min(1, max(0, (end - vertex.co.x) / 0.06 + 0.5)) if end < length else 1
            if weight:
                group.add([vertex.index], weight, "REPLACE")
    skin.data.materials.append(toon_material())


def toon_material():
    material = bpy.data.materials.new("toon")
    material.use_nodes = True
    tree = material.node_tree
    tree.nodes.clear()
    nodes = [tree.nodes.new(f"ShaderNode{kind}") for kind in ("BsdfDiffuse", "ShaderToRGB", "ValToRGB", "Emission", "OutputMaterial")]
    for left, right in zip(nodes, nodes[1:]):
        tree.links.new(left.outputs[0], right.inputs[0])
    ramp = nodes[2].color_ramp
    ramp.interpolation = "CONSTANT"
    ramp.elements[0].color = (0.45, 0.16, 0.06, 1)
    ramp.elements[1].position, ramp.elements[1].color = 0.35, (0.9, 0.5, 0.25, 1)
    return material


def animate(rig):
    for name, degrees in (("upper_arm.R", 70), ("forearm.R", 80), ("hand.R", -30)):
        bone = rig.pose.bones[name]
        bone.rotation_mode = "XYZ"
        for frame, factor in ((0, -0.5), (RELEASE, 1), (LAST, 0.4)):
            bone.rotation_euler = (0, 0, 0)
            bone.rotation_euler.x = math.radians(degrees * factor)
            if name == "forearm.R":
                bone.rotation_euler.y = math.radians(60 * factor)  # Forearm twist along the bone.
            bone.keyframe_insert("rotation_euler", frame=frame)
    rig.animation_data.action.name = "probe_throw"
    bpy.context.scene.timeline_markers.new("equipmentRelease", frame=RELEASE)


def set_camera():
    scene = bpy.context.scene
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.type, camera.data.ortho_scale = "ORTHO", 2.0
    camera.location, camera.rotation_euler = (0, -4, 1), (math.pi / 2, 0, 0)
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.rotation_euler = (0.9, 0, 0.6)
    for item in (camera, sun):
        scene.collection.objects.link(item)
    scene.camera = camera
    render = scene.render
    render.engine, render.film_transparent, render.use_freestyle = "BLENDER_EEVEE", True, True
    render.resolution_x = render.resolution_y = 512
    scene.eevee.taa_render_samples = 8
    scene.view_settings.view_transform = "Standard"
    lines = scene.view_layers[0].freestyle_settings.linesets[0]
    lines.linestyle = lines.linestyle or bpy.data.linestyles.new("ink")
    lines.linestyle.thickness = 4


def run():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.frame_start, scene.frame_end = FPS, 0, LAST
    rig = build_arm()
    build_skin(rig)
    animate(rig)
    set_camera()
    poses = []
    for half in range(2 * LAST + 1):
        scene.frame_set(half // 2, subframe=(half % 2) / 2)
        poses.append({
            name: [list(row) for row in rig.matrix_world @ rig.pose.bones[name].matrix] for name, _, _ in BONES
        })
    bpy.ops.export_scene.gltf(
        filepath=f"{OUT}/probe.glb", export_animation_mode="ACTIONS",
        export_def_bones=True, export_force_sampling=True, export_yup=True,
    )
    marker = {m.name: m.frame / FPS for m in scene.timeline_markers}
    with open(f"{OUT}/probe.json", "w", encoding="utf-8") as file:
        json.dump({"fps": FPS, "duration": LAST / FPS, "markers": marker, "half_frame_poses": poses}, file)
    bpy.ops.wm.save_as_mainfile(filepath=f"{OUT}/probe.blend")
    print(f"BLENDER exported probe.glb, marker {marker}")


run()
