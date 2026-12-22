"""What can be wrong with a model, measured. Every finding carries a code, the numbers, and
a fix. Limits come from the contract in art3d/README.md."""

import os

import bmesh
import bpy
import numpy as np

import common

INFLUENCES, INFLUENCES_MAX = 4, 8


def examine(items, rigs, job, report):
    """Everything `inspect` reports, and what `export` insists on."""
    if len(rigs) > 1:
        report_extra_rigs(rigs, report)
    limit = job.get("influences", INFLUENCES)
    facts = {"placement": placement(items, rigs, job["height"], report)}
    facts["meshes"] = [{**geometry(item, report), "skin": skin(item, rigs, limit, report)} for item in items]
    facts["materials"], facts["images"] = materials(report)
    facts["skeletons"] = [skeleton(rig, report) for rig in rigs]
    facts["animation"] = clips(rigs, report)
    return facts


def report_extra_rigs(rigs, report):
    report.problem("warning", "several-skeletons", f"The file has {len(rigs)} skeletons: {', '.join(rig.name for rig in rigs)}. Only the clips of {rigs[0].name} are used.",
                   "Keep one skeleton: the characters share a single one.")


def shape_modifiers(item):
    return [mod.name for mod in item.modifiers if mod.type != "ARMATURE" and mod.show_viewport]


def world_points(item, evaluated=None):
    source = item.evaluated_get(evaluated) if evaluated else item
    mesh = source.to_mesh() if evaluated else item.data
    points = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", points)
    if evaluated:
        source.to_mesh_clear()
    matrix = np.array(item.matrix_world)
    return points.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]


def bounds(items, frames=None):
    """Lowest and highest corner over the posed meshes, optionally across several frames."""
    scene, low, high = bpy.context.scene, [], []
    for frame in frames or [scene.frame_current]:
        scene.frame_set(frame)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        for item in items:
            points = world_points(item, depsgraph)
            if len(points):
                low.append(points.min(axis=0))
                high.append(points.max(axis=0))
    if not low:
        raise common.ToolError("empty-mesh", "The meshes contain no vertices.", "Export the model again.")
    return np.min(low, axis=0), np.max(high, axis=0)


def geometry(item, report):
    """Counts and topology. Seam duplicates are welded first: glTF splits every vertex at a
    UV or normal seam, and without the weld each seam would look like a hole."""
    mesh = item.data
    form = bmesh.new()
    form.from_mesh(mesh)
    facts = {"name": item.name, "vertices": len(form.verts), "triangles": sum(len(f.verts) - 2 for f in form.faces),
             "ngons": sum(len(f.verts) > 4 for f in form.faces), "uv_layers": [layer.name for layer in mesh.uv_layers],
             "materials": [slot.name if slot else None for slot in mesh.materials]}
    size = max(item.dimensions) or 1
    bmesh.ops.remove_doubles(form, verts=form.verts, dist=size * 1e-6)
    facts["welded_vertices"] = len(form.verts)
    facts["loose_vertices"] = sum(not v.link_faces for v in form.verts)
    facts["open_edges"] = sum(e.is_boundary for e in form.edges)
    facts["crowded_edges"] = sum(len(e.link_faces) > 2 for e in form.edges)
    facts["flipped_edges"] = sum(len(e.link_faces) == 2 and not e.is_contiguous for e in form.edges)
    facts["empty_faces"] = sum(f.calc_area() < (size * 1e-6) ** 2 for f in form.faces)
    facts["parts"], facts["inside_out_parts"] = parts(form)
    form.free()
    judge_geometry(facts, report)
    if shape_modifiers(item):
        report.problem("info", "live-modifiers", f"{item.name} has live modifiers ({', '.join(shape_modifiers(item))}), which these counts leave out.", "Nothing to do: the export applies them.")
    return facts


def parts(form):
    """Connected pieces, and how many closed ones have a negative volume."""
    seen, count, inverted = set(), 0, 0
    for start in form.faces:
        if start in seen:
            continue
        count += 1
        piece, queue = [], [start]
        seen.add(start)
        while queue:
            face = queue.pop()
            piece.append(face)
            for edge in face.edges:
                for near in edge.link_faces:
                    if near not in seen:
                        seen.add(near)
                        queue.append(near)
        closed = all(len(edge.link_faces) == 2 for face in piece for edge in face.edges)
        inverted += closed and signed_volume(piece) < 0
    return count, inverted


def signed_volume(faces):
    return sum(face.verts[0].co.dot(face.verts[i].co.cross(face.verts[i + 1].co))
               for face in faces for i in range(1, len(face.verts) - 1))


def judge_geometry(facts, report):
    name = facts["name"]
    findings = [
        ("inside_out_parts", "error", "inside-out", "closed part(s) have faces pointing inwards", "Edit Mode, select all, Mesh > Normals > Recalculate Outside."),
        ("flipped_edges", "warning", "mixed-normals", "edges join faces that point opposite ways", "Edit Mode, select all, Mesh > Normals > Recalculate Outside."),
        ("crowded_edges", "warning", "non-manifold", "edges are shared by three or more faces", "Select > All by Trait > Non Manifold, then delete the inner faces."),
        ("open_edges", "info", "open-edges", "edges border a hole", "Expected on hems, sleeves and cuffs. Fill any other hole before skinning."),
        ("loose_vertices", "warning", "loose-vertices", "vertices belong to no face", "Mesh > Clean Up > Delete Loose."),
        ("empty_faces", "warning", "empty-faces", "faces have no area", "Mesh > Clean Up > Degenerate Dissolve."),
    ]
    for key, severity, code, text, fix in findings:
        if facts[key]:
            report.problem(severity, code, f"{name}: {facts[key]} {text}.", fix)
    if not facts["uv_layers"]:
        report.problem("warning", "no-uvs", f"{name} has no UV map, so it cannot be textured.", "Unwrap it, or export again with texture coordinates.")
    if not any(facts["materials"]):
        report.problem("warning", "no-material", f"{name} has no material.", "Assign one before judging the look.")


def materials(report):
    used = {slot.material for item in common.meshes() for slot in item.material_slots if slot.material}
    return [{"name": item.name, "images": sorted({node.image.name for node in item.node_tree.nodes
                                                  if node.type == "TEX_IMAGE" and node.image})}
            for item in sorted(used, key=lambda item: item.name)], images(used, report)


def images(used, report):
    found = {node.image for item in used for node in item.node_tree.nodes if node.type == "TEX_IMAGE" and node.image}
    facts = []
    for image in sorted(found, key=lambda image: image.name):
        path = bpy.path.abspath(image.filepath) if image.filepath else None
        missing = not image.packed_file and image.source == "FILE" and not is_real_file(path)
        facts.append({"name": image.name, "size": list(image.size), "packed": bool(image.packed_file), "missing": missing})
        if missing:
            report.problem("error", "missing-texture", f"Texture '{image.name}' is not in the file or at {path}.",
                           "Put the image there (if it is a Git LFS pointer, run git lfs pull), or export with textures embedded (.glb always embeds them).")
    return facts


def is_real_file(path):
    if not path or not os.path.isfile(path):
        return False
    with open(path, "rb") as file:
        return not file.read(40).startswith(b"version https://git-lfs")


def skeleton(rig, report):
    names = {bone.name for bone in rig.data.bones}
    roots = [bone.name for bone in rig.data.bones if not bone.parent]
    odd = sorted(name for name in names if name[-2:] in (".L", ".R") and name[:-1] + ("R" if name[-1] == "L" else "L") not in names)
    if odd:
        report.problem("warning", "unpaired-bones", f"No opposite side for: {', '.join(odd)}.", "Add or rename the partner bone.")
    if not any(name[-2:] in (".L", ".R") for name in names):
        report.problem("info", "side-names", "No bone name ends in .L or .R.", "Fine for a source file. The shared rig needs anatomical .L and .R names.")
    return {"name": rig.name, "bones": len(names), "deform_bones": sum(bone.use_deform for bone in rig.data.bones),
            "roots": roots, "bone_names": sorted(names)}


def skin(item, rigs, limit, report):
    """Weights as the game would read them: per vertex, only groups that name a bone."""
    rig = next((mod.object for mod in item.modifiers if mod.type == "ARMATURE" and mod.object), None)
    if not rig:
        if rigs:
            report.problem("warning", "unskinned-mesh", f"{item.name} is not skinned to a skeleton.", "Parent it to a bone or skin it, or it will not follow the body.")
        return None
    deform = {bone.name for bone in rig.data.bones if bone.use_deform}
    groups = {group.index: group.name for group in item.vertex_groups}
    counts, off, used, stray = [], 0, set(), sorted(set(groups.values()) - {bone.name for bone in rig.data.bones})
    for vertex in item.data.vertices:
        held = [(groups[g.group], g.weight) for g in vertex.groups if g.weight > 1e-4 and groups.get(g.group) in deform]
        counts.append(len(held))
        used.update(name for name, _ in held)
        off += bool(held) and abs(sum(weight for _, weight in held) - 1) > 0.01
    facts = {"skeleton": rig.name, "max_influences": max(counts, default=0), "unweighted_vertices": counts.count(0),
             "unnormalised_vertices": off, "bones_without_skin": sorted(deform - used), "groups_without_bone": stray}
    judge_skin(item.name, facts, (limit, sum(count > limit for count in counts)), report)
    return facts


def judge_skin(name, facts, limited, report):
    limit, over = limited
    if facts["unweighted_vertices"]:
        report.problem("error", "unweighted-vertices", f"{name}: {facts['unweighted_vertices']} vertices follow no bone and will stay behind.",
                       "Weight Paint > Weights > Assign Automatic from Bones, or delete the vertices if they are stray.")
    if facts["unnormalised_vertices"]:
        report.problem("warning", "weights-not-normalised", f"{name}: weights on {facts['unnormalised_vertices']} vertices do not add up to 1.", "Weight Paint > Weights > Normalize All.")
    if facts["groups_without_bone"]:
        report.problem("warning", "groups-without-bone", f"{name}: vertex groups name no bone: {', '.join(facts['groups_without_bone'])}.", "Rename the group to its bone or delete it.")
    if facts["max_influences"] > INFLUENCES_MAX:
        report.problem("error", "too-many-influences", f"{name}: up to {facts['max_influences']} bones pull one vertex; Godot stores at most {INFLUENCES_MAX}.", "Weight Paint > Weights > Limit Total.")
    elif over:
        report.problem("warning", "influences-cut", f"{name}: {over} vertices use more than {limit} bones, and the export keeps only the strongest {limit}.",
                       "Weight Paint > Weights > Limit Total to 4, or export with --influences 8.")


def placement(items, rigs, height, report):
    """Size, ground contact and facing in the bind pose, against the contract."""
    for rig in rigs:
        rig.data.pose_position = "REST"
    low, high = bounds(items)
    for rig in rigs:
        rig.data.pose_position = "POSE"
    size = high - low
    facts = {"size_m": [round(float(v), 4) for v in size], "lowest_m": round(float(low[2]), 4),
             "centre_m": [round(float(v), 4) for v in (low + high) / 2], "facing": facing(rigs)}
    for item in items + rigs:
        if any(abs(value - 1) > 1e-3 for value in item.scale):
            report.problem("error" if min(item.scale) < 0 else "warning", "unapplied-scale", f"{item.name} has an object scale of {tuple(round(v, 4) for v in item.scale)}.",
                           "Object Mode, select the rig and meshes, Object > Apply > Scale.")
    if size[2] < max(size[0], size[1]) * 0.8:
        report.problem("warning", "not-upright", f"The model is wider ({size[0]:.2f} x {size[1]:.2f} m) than it is tall ({size[2]:.2f} m).", "It may be lying down. Rotate it to stand along Z, then apply the rotation.")
    if abs(size[2] / height - 1) > 0.03:
        report.problem("warning", "height", f"It stands {size[2]:.3f} m tall; {height:.3f} m is expected.",
                       "Unrigged: import with --fit to scale it. Rigged: scale rig and mesh together in Blender, then apply the scale.")
    if abs(low[2]) > 0.02:
        report.problem("warning", "off-ground", f"Its lowest point is {low[2]:+.3f} m from the ground.", "Move the soles to Z = 0 and apply the location, or import with --fit if it is unrigged.")
    if facts["facing"] not in ("-Y", "unknown"):
        report.problem("warning", "facing", f"It faces {facts['facing']}; the pipeline expects -Y (Blender's front view).", "Rotate it about Z, then apply the rotation.")
    return facts


def facing(rigs):
    """Forward is up x anatomical left-to-right, read from any .L/.R (or Left/Right) bone pair."""
    for rig in rigs:
        for bone in rig.data.bones:
            partner = next((rig.data.bones.get(bone.name.replace(a, b)) for a, b in ((".L", ".R"), ("Left", "Right"), ("left", "right"), ("_L", "_R"), ("_l", "_r"))
                            if a in bone.name and rig.data.bones.get(bone.name.replace(a, b))), None)
            if partner:
                left = rig.matrix_world.to_3x3() @ (bone.head_local - partner.head_local)
                if left.length > 1e-4:
                    axis = "X" if abs(left.y) > abs(left.x) else "Y"
                    forward = left.y if axis == "X" else -left.x
                    return ("+" if forward > 0 else "-") + axis
    return "unknown"


def clips(rigs, report):
    fps = common.scene_fps()
    found = []
    for action in common.rig_actions(rigs[0] if rigs else None):
        start, end = action.frame_range
        found.append({"name": action.name, "frames": [round(start, 2), round(end, 2)], "seconds": round((end - start) / fps, 4),
                      "markers": {marker.name: marker.frame for marker in action.pose_markers}})
    if found and abs(fps - common.FPS) > 0.01:
        report.problem("warning", "frame-rate", f"The scene runs at {fps:g} fps; the pipeline uses {common.FPS}.", "Set Output > Frame Rate to 60 before animating.")
    return {"fps": fps, "actions": found}
