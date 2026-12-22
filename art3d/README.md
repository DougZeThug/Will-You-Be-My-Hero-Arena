# 3D character pipeline

The owner's direction from 2026-12-22, and the one spec for it. Characters are now
**authored in 3D and presented as our existing 2D illustration**. 3D is a production
method, not a new look.

```
Meshy AI -> Blender -> { sprites | live 3D } -> Godot
 base mesh   cleanup, rig,    two delivery        presentation only
             animation, look  routes, undecided   TypeScript decides every result
```

Priorities, in order: (1) fluid, believable human movement, (2) each character's identity
and the illustrated sports-card look, (3) convincing anatomy and equipment contact,
(4) reuse across characters and sports, (5) automated, reproducible production, (6) little
manual work. When two conflict, the lower number wins.

**Status: M1 passed on 2026-12-22; M2 waits for the owner.** No character model exists yet. See the
[roadmap](#roadmap). The Phaser build and all its 2D rigs stay as they are.

## Where things live

| Stage | Path | Rule |
|---|---|---|
| Meshy source | `art3d/characters/<name>/meshy/<name>_meshy_v001.glb` | Immutable. A new generation is a new `v###`. |
| Working file | `art3d/characters/<name>/<name>.blend` | One file, no `_final` or `_v2` copies. Git is its history. |
| Textures | `art3d/characters/<name>/textures/` | External to the `.blend`, so a save does not store them again. |
| Shared rig, look, camera | `art3d/shared/<name>.blend` | M1's rig, neutral body and throw go in `art3d/shared/rig.blend`. |
| Processing | `work/art3d/` | Ignored, disposable. |
| Export, live 3D | `godot/assets/characters/<name>/model/<name>.glb` | Generated from the `.blend` by a script, never edited. |
| Export, sprites | `godot/assets/characters/<name>/sprites/<clip>_<view>_<page>.png` | Same. |
| Export, clip facts | `godot/assets/characters/<name>/clips.json` | One sidecar for both routes (see below). |
| Review | `work/qa/art3d/` | Disposable. Curated evidence goes to `docs/review/art3d-<topic>/`. |

Names are lowercase `snake_case`. Create a folder with its first file. Sources stay outside
`godot/` so that Godot never imports them; nothing here ships in the web build.
`godot/assets/doug/` is older 2D placeholder art and is not part of this pipeline.

### Provenance

One `PROVENANCE.json` per character, in `art3d/characters/<name>/`, covers its sources **and**
its exports. `art3d/shared/` has its own. Add it with the first file. Paths are from the
repository root:

```json
{ "schema": "arena-provenance-3d-v1", "character": "doug", "files": [
  { "path": "art3d/characters/doug/meshy/doug_meshy_v001.glb", "sha256": "...",
    "label": "generated",
    "tool": "Meshy <model id>", "date": "YYYY-MM-DD", "settings": {}, "licence": "...",
    "inputs": [{ "path": "public/assets/doug/character.png", "sha256": "..." }],
    "changes": "none" } ] }
```

- `label` is `generated` (AI output), `derived` (edited from a listed input) or `authored`.
- Exports are `derived`: record the `.blend` hash, the script and the Blender version.
- Reference images are cropped or matted as copies. Cards and existing sources stay
  byte-preserved.
- Never claim a likeness match, measured motion or unseen views that nobody verified.
- Meshy deletes API results after 3 days (14 on a Studio team): download and hash at once.

### Git and large files

- Git LFS covers binary types under `art3d/` and `godot/assets/characters/` only
  ([`.gitattributes`](../.gitattributes)). Existing binaries stay in plain Git; never run
  `git lfs migrate`.
- Cloud sessions and CI clone LFS files as **pointers**. Fetch what you need:
  `git lfs pull --include "art3d/characters/doug/**"`. If Blender or Godot cannot read a
  file, check for a pointer first.
- Pushing and fetching LFS objects works from the cloud session (tested 2026-12-22). Before
  committing binaries, run `git lfs fsck --pointers`.
- Every committed version is stored whole and GitHub's free allowance is 10 GiB of storage
  and 10 GiB of download a month. Commit a `.blend` at a passed gate, not at every save.
- **This repository is public.** Whatever is committed here, likenesses included, is
  published and hard to withdraw. Never commit photographs of real people.

## Rig and clip contract

Fixed now, because both routes and both characters depend on it. Everything else (finger
bones, twist bones, extra sockets, locomotion metadata) is decided with the first real rig.

| Item | Rule |
|---|---|
| Units | Metres, applied scale, Z up in Blender. Dan and Doug both stand 1.727 m (5'8"). |
| Origin | On the ground between the feet. The simulation owns court position; clips may step and shift weight but never carry court travel. |
| Skeleton | One shared skeleton: same bone names, hierarchy and rest orientation. Bone lengths may differ per character. |
| Sides | Anatomical `.L` / `.R`. **Trap:** in the legacy rigs `_L` / `_R` are image sides, and `clavicle_L`, `forearm_L` drive the right, throwing arm. |
| Export | Deform bones only, constraints and IK baked at 60 fps. |
| Skin influences | Start at 4 per vertex. Use up to 8 if the deformation test needs it. |
| Equipment | Held at `palm.R` / `palm.L` until the release marker, then flown by game code. |
| Squash and stretch | Applied by the presentation at the actor root, never baked. |

Animate at **60 fps** with markers on whole frames. glTF drops Blender's markers
(measured), so the export script writes them to `clips.json` as seconds, together with
duration and the palm transform per frame. Set Godot's import `animation/fps` to 60; its
default of 30 would resample the motion. Turn off `animation/remove_immutable_tracks` too: it
drops tracks that equal the rest pose, and those bones then keep the last clip's pose
(measured: a hand half a metre off). In Blender, give every action a fake user (the shield
icon), or a clip that is not in use is lost when the file is saved.

Reuse the existing vocabulary: clip names from
[`ClipNames.ts`](../lib/arena/engine/performance/ClipNames.ts), marker names from the
[takes](../lib/arena/engine/performance/takes/README.md). For the first throw, `underhand`:

| Seconds | anticipate | windup | windupPeak | equipmentRelease | finish | holdEnd | duration |
|---|---|---|---|---|---|---|---|
| Doug | 0.083 | 0.467 | 0.983 | **1.333** (frame 80) | 1.567 | 2.133 | 2.600 |
| Dan | 0.100 | 0.420 | 0.920 | **1.300** (frame 78) | 1.520 | 2.200 | 2.750 |

Snap values that fall between frames (Dan's 0.420, 0.920, 1.520); the release already sits on one.

Takes, `motion-reference/` and the 18-pose list in `godot/art/pose_battery.json` are timing,
staging and test references. Their 2D angles are not 3D joint data: they hold no axial
twist, and the battery's throw poses lead with the wrong foot for a right-hander.

`Attempt.release` in a recording is a fact about the old paper hand, not a target for a new
one. The bag flies from the new evaluated hand to the exported touch point and recorded
target. That export does not exist yet; build it when M5 needs it, from the saved recording.

## Look

What each person must look like, and which file wins when references disagree:
[`characters/IDENTITY.md`](characters/IDENTITY.md).

- **Ink:** near-black and varied, heavier on the silhouette than inside. About 2-3 px at
  720 px tall, 1-1.5 px at court size (371 px front lane, 260 px back lane).
- **Shading:** two or three flat tones plus drawn hatching, soft frontal light, no rim, no
  gloss, no smooth gradients, no light baked into colour textures.
- **Print and logos:** projected from our own artwork. AI lettering is never trusted.
- **Engine only:** court shadow, warm tint, lane-depth scale. Never bake them.
- **Camera:** orthographic, at the approved angles. No free rotation; it breaks the paper
  illustration.

Reject on sight: plastic or clay surfaces, glossy skin or lenses, one uniform outline,
symmetrised faces, the two men drifting to one face, lines or texture that crawl in motion.

## Delivery routes: compare, do not choose yet

Say **sprites** and **live 3D**, not A and B (`godot/PROTOTYPES.md` uses those letters).

| | Sprites | Live 3D |
|---|---|---|
| What | Blender renders frames; Godot shows them in 2D | Godot renders the `.glb` through an orthographic `SubViewport` in the 2D court |
| Likely strength | Full control of ink and shading | Any timing or blend, small files, bag occlusion for free |
| Must prove | Memory at real clip length, blends for Play, bag between fingers, no shimmer | The ink look in Godot, stable lines, cost on a real GPU |

Fair comparison rules: same `.blend`, clip, camera, court and bag flight. Each route gets
its own best effort at the look. Neither is held to the other's limits: live 3D may use
Forward+ if Compatibility cannot draw the ink, and sprites may use dense frames if memory
allows. The owner judges normal-speed video without being told which is which. Memory and
frame time come from a real GPU, never this container.

Blender's Shader-to-RGB toon node is EEVEE-only and does not travel in a `.glb`, so a look
approved in Blender alone would favour sprites. Approve looks in both renderers.

## Roadmap

One character, one throw, one gate at a time. Do not start the next milestone, a second
character or a second sport before the gate passes. "Owner" means Doug approves.

| | Work | Passes when | Needs from outside |
|---|---|---|---|
| **M0** | This preparation | Done 2026-12-22 | |
| **M1 Motion** (passed 2026-12-22 in round 1: the owner chose "Yes, clearly better") | Doug's cornhole throw on a **neutral 5'8" body** with the shared rig | Motion gate below, and the owner clearly prefers it to the current throw at normal speed. If three rounds fail, try motion capture before going on. | Nothing |
| **M2 Model** | Meshy pilot for Doug, then cleanup, topology, skinning to the M1 rig | Every item in IDENTITY.md present; shoulder, hem, knee and chin heights within 3% of stature; five separate fingers; the 18 poses show no collapse, tearing or clipping at court size | Owner's identity rulings, paid Meshy account and credit budget |
| **M3 Look** | Doug standing, in Blender and in Godot | Owner names him without a label and accepts him beside the card and the current rig at court size, in both renderers | Owner |
| **M4 Performance** | The M1 throw on Doug, bag in hand | Motion gate again, now with cloth, fingers and bag | |
| **M5 Route** | Time the five canned tweaks on the Phaser build first. Then the recording export, and the M4 throw through both routes in the Godot court | Slice checks in [`godot/EVALUATION.md`](../godot/EVALUATION.md); the owner picks the route, recorded there | A machine with a real GPU |
| **M6 Reuse** | Dan on the same skeleton and scripts | Dan reaches M4 quality with no change to the shared skeleton, then Gate 1 in `godot/EVALUATION.md`. Other sports wait for Gate 2. | |

### Motion gate

The owner approves normal-speed video at court size, plus a black-silhouette pass. Numbers
support that decision and never replace it. Changing a number follows the threshold rule in
`godot/EVALUATION.md`: its own commit, with the reason, before results exist. M1 uses a
proxy bag at `palm.R`; the finger and cloth criteria start at M4.

| Phase | Must read as |
|---|---|
| Anticipation | Left foot leads for a right-hander. Weight settles. Palm supports the bag, thumb on top. |
| Force | Pelvis reverses at least 2 frames before the arm. Pelvis, chest, arm and hand peak in that order. Visible hip and chest turn. |
| Release | Hand near peak speed. Bag moves at most 1 mm in the palm until the marker, and its position and velocity continue through it. Fingers open without a pop. |
| Follow-through | Arm and chest carry on. Rear heel rolls over a fixed toe. No hard stop. |
| Recovery | Elbow returns by a different path. Hips settle last. Ends in the idle pose. |

Throughout: a planted foot slides or sinks at most 3 mm, bone lengths stay constant, no
knee pops, and no two body parts start or stop on the same frame by accident.

## Tools

One command, the same on Windows and Linux. Windows needs only Node; Linux also `curl`,
`tar`, `unzip` and, without a display, `xvfb-run`, which cloud sessions have:

```sh
pnpm art3d setup                  # pinned Blender 5.2.6 LTS and Godot 4.7.2 into ~/.cache, checksums verified
pnpm art3d verify                 # runs every tool on a temporary mannequin and checks the results, about 40 s
pnpm art3d help                   # all commands and options

pnpm art3d inspect <model>        # size, facing, mesh, material, texture, bone and skin-weight problems, each with a fix
pnpm art3d import <model> --blend art3d/characters/doug/doug.blend --fit
pnpm art3d turnaround <model>     # eight transparent views and a contact sheet
pnpm art3d animate <file> --view right --step 2     # transparent frames, contact sheet and MP4
pnpm art3d render <file> --frame 80 --look silhouette
pnpm art3d throw                  # rebuild art3d/shared/rig.blend: neutral body, shared skeleton, the throw
pnpm art3d motion <file.blend>    # the motion gate's numbers
pnpm art3d compare <a.png> <b.png>
pnpm art3d export <file.blend> --out godot/assets/characters/doug
```

- Every command leaves `report.json` (problems have a code, a message and a fix) and
  `blender.log` in `work/qa/art3d/<command>/<file>/`. Exit status 0 is done, 1 means it found
  problems, 2 means it could not run. **Open the contact sheet**; a clean report is not a
  good-looking model.
- `import` never replaces an existing `.blend`. `--fit` scales an unrigged mesh to 5'8" and
  stands it on the ground. FBX motion at another rate is retimed to 60 fps.
- `export` bakes IK, writes `clips.json` from the action's **pose markers** (not timeline
  markers), applies modifiers, and refuses a model with errors. It imports its own result and
  compares shape and motion before replacing the previous export.
- **The throw is a table of keys** in `tools/blender/underhand.py`, and the body and skeleton are
  built by `tools/blender/neutral.py` from a CC0 mesh. Change those and run `throw --replace`;
  edits made by hand in `rig.blend` are lost by a rebuild. Update its hash in
  `shared/PROVENANCE.json` when you commit it. Objects named `preview_*`, such as the bag, are never exported.
- `motion` checks planted feet, knees, the order of force, release, bag and recovery. Passing
  says nothing about whether the throw looks good.
- Previews use Cycles on the CPU, so they need no display and look the same everywhere. They
  judge shape, skinning and motion, never the final look. `--engine eevee` is there for looks
  that need Shader-to-RGB.
- Text, contact sheets, comparison and video use what ships inside Blender. Do not add
  FFmpeg, ImageMagick or Python packages for them.
- To use another Blender or Godot on one computer, set `BLENDER_BIN` / `GODOT_BIN`, or write
  `art3d/tools/local.json` (ignored by Git): `{ "blender": "D:/Apps/Blender 5.2/blender.exe" }`.
- New Blender work is a Python module in `art3d/tools/blender/`, so that every export can be
  rebuilt. Add one when a real asset needs it, not before, and give it a step in
  `lib/verify.mjs`. CI runs the self-test on Windows and Linux without the two graphics steps.
- Measured facts are in [`godot/PROBES.md`](../godot/PROBES.md). Current official docs:
  [Blender glTF](https://docs.blender.org/manual/en/5.2/addons/import_export/scene_gltf2.html),
  [Godot 3D import](https://docs.godotengine.org/en/4.7/tutorials/assets_pipeline/importing_3d_scenes/index.html),
  [Meshy multi-image](https://docs.meshy.ai/en/api/v2/multi-image-to-3d). Check them before
  relying on a flag or a model name.

Setting up a desktop computer, and what still needs checking there:
[`LOCAL-HANDOFF.md`](../LOCAL-HANDOFF.md).

### Meshy rules

Spend credits only when the owner has asked for that generation, and state the cost first.
Send 1-4 consistent views, front first, in A-pose, and look at the untextured mesh before
paying for texture. Its auto-rig and stock motions may help a test but are never the shared
rig or the shipped motion. Free-plan output is CC BY 4.0, which lets anyone reuse the
likeness, so use a paid plan and confirm the current terms first.

## Owner decisions

Answered by the owner on 2026-12-22:

- **Consent:** Dan and Doug both agree to their likeness going to Meshy, and to textured 3D
  models of them in this public repository. Each upload still needs its own request.
- **Meshy:** the owner will use a paid plan. No credit budget is set yet, so state the cost
  and get a yes before each generation.
- **Effort cap:** the Godot charter's 40 agent-days cover both routes together.

Still open, needed before M2 but not for M1: the identity rulings in
[`characters/IDENTITY.md`](characters/IDENTITY.md), and the credit budget.
