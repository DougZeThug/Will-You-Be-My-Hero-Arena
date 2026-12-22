"""Inspect a model (`inspect`), or bring one in as an editable working file (`import`)."""

import os

import bpy
from mathutils import Matrix

import checks
import common


def work(job, report):
    common.load(job["input"])
    items, rigs = common.require_meshes(), common.armatures()
    if job["fit"]:
        fit(items, rigs, job["height"])
    facts = report.data["model"] = {"placement": checks.placement(items, rigs, job["height"], report)}
    facts["meshes"] = [{**checks.geometry(item, report), "skin": checks.skin(item, rigs, report)} for item in items]
    facts["materials"], facts["images"] = checks.materials(report)
    facts["skeletons"] = [checks.skeleton(rig, report) for rig in rigs]
    facts["animation"] = checks.clips(rigs, report)
    if not rigs:
        report.problem("info", "no-skeleton", "The model has no skeleton.", "Expected for a fresh Meshy mesh. It needs the shared rig before it can move.")
    if job.get("blend"):
        save(job["blend"], report)


def fit(items, rigs, height):
    """Scale to the wanted height, soles on the ground, centred between the feet."""
    if rigs:
        raise common.ToolError("fit-rigged", "--fit only works on a model without a skeleton.",
                               "Scale rig, mesh and clips together in Blender, then Object > Apply > All Transforms.")
    low, high = checks.bounds(items)
    middle = (low + high) / 2
    move = Matrix.Scale(height / float(high[2] - low[2]), 4) @ Matrix.Translation((-middle[0], -middle[1], -low[2]))
    world = {item: move @ item.matrix_world for item in items}
    for item in items:
        item.data = item.data.copy()  # Two objects may share one mesh.
        item.parent = None
        item.data.transform(world[item])
        item.data.update()
        item.matrix_world = Matrix.Identity(4)


def file_name(image):
    stem, suffix = os.path.splitext(image.name)
    return bpy.path.clean_name(stem) + (suffix or "." + image.file_format.lower().replace("jpeg", "jpg"))


def save(path, report):
    """Textures go beside the .blend, byte for byte, so that saving it again does not store
    them again. An existing working file holds somebody's edits and is never replaced."""
    if os.path.exists(path):
        raise common.ToolError("blend-exists", f"{path} already exists, and it may hold edits.", "Choose another --blend, or delete the old file yourself.")
    folder = os.path.join(os.path.dirname(path), "textures")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path)
    for image in bpy.data.images:
        if not image.packed_file:
            continue
        target = os.path.join(folder, file_name(image))
        if os.path.exists(target):
            raise common.ToolError("texture-exists", f"{target} already exists.", "Import into an empty folder, or delete the old texture yourself.")
        os.makedirs(folder, exist_ok=True)
        with open(target, "wb") as file:
            file.write(image.packed_file.data)
        image.unpack(method="REMOVE")
        image.source, image.filepath = "FILE", bpy.path.relpath(target)
        report.output(target)
    bpy.context.preferences.filepaths.save_version = 0  # No .blend1 of a file made a moment ago.
    bpy.ops.wm.save_as_mainfile(filepath=path)
    report.output(path)
