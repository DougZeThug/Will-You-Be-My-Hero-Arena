extends Node
## Rendered probe (needs Xvfb): does one Blender action survive as a live 3D character?
## Loads the synthetic arm written by art3d/tools/probe_build.py, checks every bone's position
## and rotation (forearm twist included) against Blender's own, on whole and half frames in a
## shuffled seek order, then draws it through an orthographic SubViewport over a 2D background in the project's Compatibility renderer.
##   art3d/tools/probe.sh

const TOLERANCE_M := 0.0001
const TOLERANCE_DEG := 0.01


func _ready() -> void:
	var dir := OS.get_environment("ART3D_PROBE_DIR")
	var facts: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir + "/probe.json"))
	var state := GLTFState.new()
	var document := GLTFDocument.new()
	if document.append_from_file(dir + "/probe.glb", state) != OK:
		push_error("GLB did not load")
		get_tree().quit(1)
		return
	var arm := document.generate_scene(state, facts.fps)
	var view := _ortho_view(arm)
	var skeleton: Skeleton3D = arm.find_children("*", "Skeleton3D", true, false)[0]
	var player: AnimationPlayer = arm.find_children("*", "AnimationPlayer", true, false)[0]
	player.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
	var clip := player.get_animation_list()[0]
	var animation := player.get_animation(clip)
	print("GLTF clip=%s length=%.4f blender=%.4f markers_in_glb=%d" % [clip, animation.length, facts.duration, animation.get_marker_names().size()])

	player.play(clip)
	print("GLTF bones ", facts.half_frame_poses[0].keys())
	var worst := _worst_errors(player, skeleton, facts, 0)
	print("GLTF whole frames, shuffled seeks: worst %.6f m, %.4f deg" % [worst.x, worst.y])
	var between := _worst_errors(player, skeleton, facts, 1)
	print("GLTF half frames (reported, not gated): worst %.6f m, %.4f deg" % [between.x, between.y])

	player.seek(facts.markers.equipmentRelease, true)
	for i in 3:
		await RenderingServer.frame_post_draw
	var shot := get_viewport().get_texture().get_image()
	shot.save_png(dir + "/live3d_release.png")
	var hole := view.get_texture().get_image().get_pixel(2, 2).a
	print("GLTF SubViewport transparent corner alpha=%.3f renderer=%s" % [hole, RenderingServer.get_current_rendering_method()])
	get_tree().quit(0 if worst.x <= TOLERANCE_M and worst.y <= TOLERANCE_DEG and hole == 0.0 else 1)


## Largest position error (x, metres) and rotation error since the first pose (y, degrees),
## over whole frames (offset 0) or the halves between them (offset 1). Halves show what linear
## interpolation of the 60 fps samples costs.
func _worst_errors(player: AnimationPlayer, skeleton: Skeleton3D, facts: Dictionary, offset: int) -> Vector2:
	var worst := Vector2.ZERO
	var poses: Array = facts.half_frame_poses
	for bone_name: String in poses[0]:
		var bone := skeleton.find_bone(bone_name)
		if bone < 0:
			return Vector2(INF, INF)
		player.seek(0.0, true)
		var first := _bone_transform(skeleton, bone)
		var blender_first := _from_blender(poses[0][bone_name])
		var count := (poses.size() + 1 - offset) / 2
		for i in count:
			var half := 2 * ((i * 37) % count) + offset
			player.seek(half / (2.0 * facts.fps), true)
			var here := _bone_transform(skeleton, bone)
			var there := _from_blender(poses[half][bone_name])
			var turned := here.basis * first.basis.inverse()
			var expected := there.basis * blender_first.basis.inverse()
			# Chord between axes, not Quaternion.angle_to: acos near zero has a 0.05 degree noise floor.
			var chord := maxf(turned.x.distance_to(expected.x), turned.y.distance_to(expected.y))
			chord = maxf(chord, turned.z.distance_to(expected.z))
			worst = worst.max(Vector2(here.origin.distance_to(there.origin), rad_to_deg(2.0 * asin(chord / 2.0))))
	return worst


func _bone_transform(skeleton: Skeleton3D, bone: int) -> Transform3D:
	return skeleton.global_transform * skeleton.get_bone_global_pose(bone)


## Blender is Z-up, glTF and Godot are Y-up: (x, y, z) becomes (x, z, -y).
func _from_blender(rows: Array) -> Transform3D:
	var column := func(c: int) -> Vector3: return Vector3(rows[0][c], rows[2][c], -rows[1][c])
	return Transform3D(Basis(column.call(0), column.call(1), column.call(2)), column.call(3))


func _ortho_view(arm: Node) -> SubViewport:
	var backdrop := ColorRect.new()
	backdrop.color = Color(0.95, 0.55, 0.25)
	backdrop.size = Vector2(512, 512)
	add_child(backdrop)
	var view := SubViewport.new()
	view.size = Vector2i(512, 512)
	view.transparent_bg = true
	view.own_world_3d = true
	view.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	add_child(view)
	view.add_child(arm)
	for mesh: MeshInstance3D in arm.find_children("*", "MeshInstance3D", true, false):
		mesh.material_override = _ink_material()
	var camera := Camera3D.new()
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.size = 2.0
	camera.position = Vector3(0, 1, 4)
	view.add_child(camera)
	var sprite := Sprite2D.new()
	sprite.centered = false
	sprite.texture = view.get_texture()
	add_child(sprite)
	return view


## Unshaded fill plus an inverted-hull second pass: the cheapest outline, no Forward+ needed.
func _ink_material() -> StandardMaterial3D:
	var ink := StandardMaterial3D.new()
	ink.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	ink.albedo_color = Color(0.08, 0.05, 0.05)
	ink.cull_mode = BaseMaterial3D.CULL_FRONT
	ink.grow = true
	ink.grow_amount = 0.008
	var fill := StandardMaterial3D.new()
	fill.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	fill.albedo_color = Color(0.9, 0.5, 0.25)
	fill.next_pass = ink
	return fill
