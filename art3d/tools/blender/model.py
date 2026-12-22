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
    report.data["model"] = checks.examine(items, rigs, job, report)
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


def file_name(image, taken):
    """A plain, unused file name that keeps the image's own type."""
    stem, suffix = os.path.splitext(image.name)
    stem, suffix = bpy.path.clean_name(stem), suffix or "." + image.file_format.lower().replace("jpeg", "jpg")
    name, count = stem + suffix, 2
    while name.lower() in taken:
        name, count = f"{stem}_{count}{suffix}", count + 1
    taken.add(name.lower())
    return name


def save(path, report):
    """Textures go beside the .blend, byte for byte, so that saving it again does not store
    them again. An existing working file holds somebody's edits and is never replaced, so
    everything that could stop the save is checked before anything is written."""
    if os.path.exists(path):
        raise common.ToolError("blend-exists", f"{path} already exists, and it may hold edits.", "Choose another --blend, or delete the old file yourself.")
    folder, taken = os.path.join(os.path.dirname(path), "textures"), set()
    for image in bpy.data.images:
        if not image.packed_file and image.source == "FILE" and checks.is_real_file(bpy.path.abspath(image.filepath)):
            image.pack()  # A texture beside an FBX would otherwise stay in the download folder.
    targets = {image: os.path.join(folder, file_name(image, taken)) for image in bpy.data.images if image.packed_file}
    for target in targets.values():
        if os.path.exists(target):
            raise common.ToolError("texture-exists", f"{target} already exists.", "Import into an empty folder, or delete the old texture yourself.")
    os.makedirs(folder if targets else os.path.dirname(path), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path)
    for image, target in targets.items():
        with open(target, "wb") as file:
            file.write(image.packed_file.data)
        image.unpack(method="REMOVE")
        image.source, image.filepath = "FILE", bpy.path.relpath(target)
        report.output(target)
    bpy.context.preferences.filepaths.save_version = 0  # No .blend1 of a file made a moment ago.
    bpy.ops.wm.save_as_mainfile(filepath=path)
    report.output(path)
