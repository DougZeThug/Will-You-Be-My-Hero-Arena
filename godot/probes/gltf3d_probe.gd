extends Node
## Does a character exported by `pnpm art3d export` arrive in Godot unchanged? Checks every
## bone on every frame against what Blender evaluated, in a shuffled seek order, then draws one
## frame through an orthographic SubViewport: as an inked figure over a 2D background, and as a
## silhouette for a pixel comparison with Blender's own. Run by `pnpm art3d verify`.
##   godot --path godot res://probes/gltf3d_probe.tscn -- <model.glb> <check.json> <frame> <out folder>
## check.json is the exporter's own measurement plus `framing`, the preview camera to match.

const TOLERANCE_M := 0.0001
const TOLERANCE_DEG := 0.01

var _args := OS.get_cmdline_user_args()


func _ready() -> void:
	var facts: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_args[1]))
	var state := GLTFState.new()
	var document := GLTFDocument.new()
	if document.append_from_file(_args[0], state) != OK:
		push_error("GLB did not load")
		get_tree().quit(1)
		return
	# Keep tracks that equal the rest pose. By default Godot drops them, and those bones would
	# then keep whatever pose the previous clip left.
	var figure := document.generate_scene(state, facts.fps, false, false)
	var view := _ortho_view(figure, facts.framing)
	var skeleton: Skeleton3D = figure.find_children("*", "Skeleton3D", true, false)[0]
	var player: AnimationPlayer = figure.find_children("*", "AnimationPlayer", true, false)[0]
	player.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
	var passed := true
	for clip: String in facts.clips:
		passed = _check_clip(player, skeleton, clip, facts) and passed
	player.play(facts.clips.keys()[0])
	player.seek(_args[2].to_float() / facts.fps, true)
	passed = await _draw(figure, view) and passed
	print("GLTF ", "passed" if passed else "FAILED")
	get_tree().quit(0 if passed else 1)


func _check_clip(player: AnimationPlayer, skeleton: Skeleton3D, clip: String, facts: Dictionary) -> bool:
	if not player.has_animation(clip):
		print("GLTF clip %s is missing" % clip)
		return false
	var expected: Dictionary = facts.clips[clip]
	var length := player.get_animation(clip).length
	player.play(clip)
	var worst := Vector2.ZERO
	for bone_name: String in expected.poses:
		worst = worst.max(_worst_errors(player, skeleton, bone_name, expected.poses[bone_name], facts.fps))
	print("GLTF clip=%s bones=%d length=%.4f blender=%.4f worst %.6f m, %.4f deg" % [clip, expected.poses.size(), length, expected.duration, worst.x, worst.y])
	return worst.x <= TOLERANCE_M and worst.y <= TOLERANCE_DEG and absf(length - expected.duration) < 0.001


## Largest position error (x, metres) and rotation error (y, degrees) of one bone.
func _worst_errors(player: AnimationPlayer, skeleton: Skeleton3D, bone_name: String, poses: Array, fps: float) -> Vector2:
	var bone := skeleton.find_bone(bone_name)
	if bone < 0:
		return Vector2(INF, INF)
	var worst := Vector2.ZERO
	for i in poses.size():
		var frame := (i * 37) % poses.size()
		player.seek(frame / fps, true)
		var here := skeleton.global_transform * skeleton.get_bone_global_pose(bone)
		var there := _transform(poses[frame])
		# Chord between axes, not Quaternion.angle_to: acos near zero has a 0.05 degree noise floor.
		var chord := maxf(here.basis.x.distance_to(there.basis.x), here.basis.y.distance_to(there.basis.y))
		chord = maxf(chord, here.basis.z.distance_to(there.basis.z))
		worst = worst.max(Vector2(here.origin.distance_to(there.origin), rad_to_deg(2.0 * asin(minf(1.0, chord / 2.0)))))
	return worst


func _transform(rows: Array) -> Transform3D:
	var column := func(c: int) -> Vector3: return Vector3(rows[0][c], rows[1][c], rows[2][c])
	return Transform3D(Basis(column.call(0), column.call(1), column.call(2)), column.call(3))


func _draw(figure: Node, view: SubViewport) -> bool:
	if DisplayServer.get_name() == "headless":
		print("GLTF pictures skipped: no display")
		return true
	_dress(figure, _ink_material())
	await _settle()
	get_viewport().get_texture().get_image().save_png(_args[3] + "/godot_inked.png")
	_dress(figure, _flat(Color.BLACK))
	await _settle()
	var shot := view.get_texture().get_image()
	shot.save_png(_args[3] + "/godot_silhouette.png")
	var corner := shot.get_pixel(2, 2).a
	print("GLTF transparent corner alpha=%.3f renderer=%s" % [corner, RenderingServer.get_current_rendering_method()])
	return corner == 0.0


func _settle() -> void:
	for i in 3:
		await RenderingServer.frame_post_draw


func _ortho_view(figure: Node, framing: Dictionary) -> SubViewport:
	var backdrop := ColorRect.new()
	backdrop.color = Color(0.95, 0.55, 0.25)
	backdrop.size = Vector2.ONE * framing.pixels
	add_child(backdrop)
	var view := SubViewport.new()
	view.size = Vector2i.ONE * int(framing.pixels)
	view.transparent_bg = true
	view.own_world_3d = true
	view.msaa_3d = Viewport.MSAA_4X
	view.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	add_child(view)
	view.add_child(figure)
	var camera := Camera3D.new()
	camera.projection = Camera3D.PROJECTION_ORTHOGONAL
	camera.size = framing.metres_tall
	camera.position = Vector3(framing.centre_gltf[0], framing.centre_gltf[1], framing.centre_gltf[2] + 5.0)
	view.add_child(camera)
	var sprite := Sprite2D.new()
	sprite.centered = false
	sprite.texture = view.get_texture()
	add_child(sprite)
	return view


func _dress(figure: Node, material: Material) -> void:
	for mesh: MeshInstance3D in figure.find_children("*", "MeshInstance3D", true, false):
		mesh.material_override = material


func _flat(color: Color) -> StandardMaterial3D:
	var flat := StandardMaterial3D.new()
	flat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	flat.albedo_color = color
	return flat


## Unshaded fill plus an inverted-hull second pass: the cheapest outline, no Forward+ needed.
func _ink_material() -> StandardMaterial3D:
	var ink := _flat(Color(0.08, 0.05, 0.05))
	ink.cull_mode = BaseMaterial3D.CULL_FRONT
	ink.grow = true
	ink.grow_amount = 0.008
	var fill := _flat(Color(0.9, 0.5, 0.25))
	fill.next_pass = ink
	return fill
