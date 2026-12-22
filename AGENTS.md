# Arena engineering router

This repository is **Will You Be My Hero? Arena**, a React application with a
reusable Phaser 2D game engine. Work from the repository root (the directory
containing this file and `package.json`). Inspect `git status` and the relevant
imports before editing; preserve unrelated local work. Follow
[`docs/GIT-WORKFLOW.md`](docs/GIT-WORKFLOW.md) for checkpoints or worktrees and
[`docs/AI-DEVELOPMENT-WORKFLOW.md`](docs/AI-DEVELOPMENT-WORKFLOW.md) for Lab and
test usage.

## Character direction: 3D-authored, 2D-looking (owner, 2026-12-22)

New characters and character motion are authored in 3D (Meshy AI, then Blender) and
presented in Godot **as the existing illustrated 2D sports-card look**. Read
[`art3d/README.md`](art3d/README.md) before any new character, rig, animation or
character-rendering work: it holds the spec, paths, provenance, roadmap and gates.

- Fluid, believable human movement comes first, then identity and look.
- Pre-rendered sprites and live orthographic 3D are both open. Do not commit to one, or
  build for only one, before the owner decides at milestone M5.
- Do not start new hand-built 2D skeletal rigs, cut-out parts or LoongBones/Spine work for
  future characters. The 2D rigs described below stay as shipped: maintain them, do not
  delete, extend or migrate them.
- The TypeScript simulation, recordings and scoring do not change for this.
- Spending Meshy or other external credits, uploading a person's likeness and publishing
  new likeness assets each need the owner's explicit request.

## Route work to the current runtime

For recorded-cornhole character performance, start with
[`docs/ANIMATION-HANDOFF.md`](docs/ANIMATION-HANDOFF.md). The normal Watch entry
is `components/arena/ArenaStage.tsx`; rig selection goes through
`components/arena/rig-provider.ts` (shared with `LiveStage.tsx`), which
dynamically injects, for cornhole, `lab/performance/provider.ts`, which composes
`CharacterPerformanceController` with `lab/performance/LoongBonesAdapter.ts`
and the side-view-v3 assets. The matching review surfaces are `/performance/`
and the `cornhole-performance` Lab scenario. Use these paths for defect fixes to
the shipped rig only; better or new motion belongs in `art3d/`.

Play **running and fighting** for Dan and Doug run on the side-view rig
through `lab/human-motion/provider.ts` → `PlayMotionRig` (the Human Motion
native animator driven from the live simulation's body). Which drawn angle
faces the camera (profile rig or front cut-out, with a paper-flip turn) is
chosen by `lib/arena/engine/characters/CharacterView.ts`. See the handoff
section on both before changing them.

Do **not** route that work to:

- the legacy previews (`character-doug`/`character-dan`, `cornhole-recorded`,
  `cornhole-paper-reference`), the `/loongbones/` proof pages and the
  `/human-motion/` research page: removed in the December 2026 simplification
  pass (see git history). Play tuning belongs in `PlayMotionRig`.
- other recorded Watch sports: separate providers/contracts that must not be
  migrated incidentally.

Historical constraints, asset provenance, and completed-pass evidence remain
in [`docs/CHARACTER-PERFORMANCE.md`](docs/CHARACTER-PERFORMANCE.md) and its
linked review documents. Consult the specific document relevant to the code
being changed; do not treat every historical review as required reading.

## Godot client experiment and the frozen Phaser build

The owner is evaluating a **Godot 4.7.2 desktop client** (Steam-first) in
[`godot/`](godot/AGENTS.md); start with [`godot/EVALUATION.md`](godot/EVALUATION.md).
The Phaser/React build above is **frozen at commit `095da1c` (tag
`phaser-legacy-095da1c`; see godot/EVALUATION.md for the tag status): bug fixes
only**, and stays the oracle for recordings, scoring, timing and world constants. A fix
that changes contract-exported data regenerates the goldens in the same change.

- Work under `godot/` follows `godot/AGENTS.md`. The TypeScript simulation stays
  authoritative; Godot never re-implements it without a recorded Gate 2 decision.
- **Explicit art request (owner):** characters, equipment and court are being
  *regenerated for Godot*, characters through the 3D pipeline in `art3d/`. That authorises
  new art under `art3d/` and `godot/assets/` only, with `PROVENANCE.json`. Everything
  else in "Art, motion, and provenance invariants" below still holds for the legacy
  build: original cards, source files, exports and hashes stay byte-preserved, and the
  approved printed-sunset direction and both characters' likenesses are the references.
- Do not route routine Phaser animation work to the Godot slice, or the reverse.

## Architecture and gameplay boundaries

- React owns menus, accessible HUD, persistence, and results. Phaser owns the
  competition canvas, character rendering, equipment, cameras, and effects.
- **Watch** replays immutable pre-simulated recordings through `ArenaGame` and
  `BattleDirector`. **Play** runs fixed-step interactive practice through
  `LiveArenaGame` and `ArenaSession`. Pause, seek, speed, replay, resize, or a
  visual change must not resimulate a winner or award points again.
- The semantic input path is device → intent → controller → event action map →
  entity/components → event rules → animation markers → presentation. Physical
  codes stay in adapters; event rules own mechanics and scoring.
- Keep simulation and geometry testable without Phaser or browser globals. Add
  sports through `EventRegistry`; do not add global sport switches.
- Live practice and Lab never change club points, entry allowances, saved
  matches, or installed characters. Preserve deterministic seeds, versioned
  historical recordings, authoritative contact scoring, and idempotent awards.
- Run browser tests in isolated contexts/origins. Never clear or seed the
  user's regular browser storage. Keep Lab globals out of the production app.

## Art, motion, and provenance invariants

- Preserve the approved printed-sunset backyard-sports direction, original
  collectible cards, likenesses, clothing, and source files unless the user
  explicitly requests art changes. Dan and Doug are both 5'8"; apply lane depth
  uniformly to rig, feet, sockets, shadows, and release velocity.
- Keep feet grounded, soft court shadows, correct equipment registration, and
  the horizontal cornhole layout. Grounded means supporting feet never slide or
  sink; real sport footwork (jumps, steps, strides) is expected. Objects remain
  attached to the evaluated hand until the semantic release marker.
- Approved style: between NBA Jam and a Saturday-morning cartoon, leaning
  cartoon, on real sport mechanics. Squash and stretch is stateless and applied
  only at the root/actor scale (never bones, limb lengths or face art) and
  returns exactly to rest. Watch effects are presentation-only; hit-stop is
  Play-only and holds the clock without dropping input.
- Draw each character from the angle that faces the camera (profile for
  travel and exchanges across the screen, front for camera-facing beats).
  Side-view rigs mirror the simulation; they never own position or results.
- Preserve connected anatomy, opaque hand exposures, sleeve/torso material
  ownership, palm and foot registration, bounded IK, and semantic markers.
  Passing numeric checks is not proof of natural motion; inspect the rendered
  action at normal speed and around release/contact/recovery.
- Current cornhole side-view rigs are Arena-authored LoongBones import assets,
  not verified unchanged editor round trips. Preserve hashes and provenance;
  do not claim unseen poses, measured motion, production-wide installation, or
  editor verification. Spine is historical and must not be activated.
- Keep original exports and artwork byte-preserved. Derived bind, geometry, or
  hand-registration fixes must remain explicitly identified as derived.

Detailed durable constraints live in
[`docs/CHARACTER-PERFORMANCE.md`](docs/CHARACTER-PERFORMANCE.md),
[`docs/review/cornhole-side-v3/README.md`](docs/review/cornhole-side-v3/README.md),
and [`docs/LOONGBONES-COMPATIBILITY.md`](docs/LOONGBONES-COMPATIBILITY.md).
Human Motion work follows its own linked review contracts.

## Multi-agent workflow (Lead / Game Director)

The primary Codex or Claude Code session acts as **Lead / Game Director**: it
talks to the user, picks only the relevant specialists, and owns the single
plan. Specialist agents live in `.codex/agents/` and `.claude/agents/`; the
full workflow, plan format, file-ownership and escalation rules are in
[`docs/MULTI-AGENT-WORKFLOW.md`](docs/MULTI-AGENT-WORKFLOW.md) for Codex and
[`CLAUDE.md`](CLAUDE.md) for Claude Code.

- Investigators and the Skeptic are read-only. Only the `implementer` normally
  edits the repository; `qa_verifier` writes evidence to `work/qa/` only.
- Never let two agents edit overlapping files at once; the Lead's plan lists
  the files the Implementer owns.
- Resolve technical questions from evidence. Ask the user only on a creative
  or gameplay fork (realistic vs exaggerated, major control feel, substantial
  visual direction, fundamentally different mechanics).
- When the user corrects or rejects a result and the lesson is reusable,
  propose the exact rule and target file; add it only after approval.

## Working and validation policy

Routine bounded local source edits, profile edits, isolated captures, and
disposable-fixture tests are authorized within the boundaries above; do not ask
for repeated approval. Do not publish, deploy, rewrite history, delete user
data, change protected art, or broaden a runtime migration without an explicit
request.

Keep code inside the lint budgets in `.oxlintrc.json` (complexity 15, depth 4,
4 params, 60-line functions, 300-line files, no nested ternaries or `!`
assertions). They report as warnings so each simplification pass can ratchet
them down; new code must not add warnings. Prefer discriminated unions keyed by
`kind` over optional-member bags, and exhaustive `switch`es over flag checks.
`pnpm metrics` reports code lines and branch points per area.

Use the smallest relevant checks while iterating. Documentation-only routing
changes do not require the full runtime suite. Runtime changes should normally
run `pnpm typecheck`, `pnpm test`, `pnpm build`, relevant browser scenarios, and
`pnpm check:regression` when its aggregate scope is warranted. Report checks
not run and why. Visual or animation changes require a real browser review and
continuous-motion evidence; do not update pixel baselines merely to silence a
failure. Store disposable evidence under ignored `work/qa/` and curated,
intentional evidence under `docs/review/`.

## Code map

| Area | Source |
|---|---|
| React / player bridges | `components/arena/`, `app/` |
| Watch / Live cores | `lib/arena/engine/core/` |
| Current cornhole performance | `lib/arena/engine/performance/`, `lab/performance/` |
| Play running/fighting side rig, views | `lab/human-motion/PlayMotionRig.ts`, `lib/arena/engine/characters/CharacterView.ts` |
| Event rules | `lib/arena/engine/events/` |
| Input/controllers | `lib/arena/engine/input/`, `lib/arena/engine/controllers/` |
| Character systems | `lib/arena/engine/characters/` |
| Per-sport stage data (equipment, lanes, decorations); add data here, not sport switches | `lib/arena/sport-stage.ts` |
| Shared geometry and math | `lib/arena/board-geometry.ts`, `lib/arena/math.ts` |
| Rig-shared Lab code, Play motion planner | `lab/rig-shared/`, `lab/human-motion/motion/` |
| Lab scenarios | `lab/scenarios.ts`, `lab/LabRuntime.ts` |
| 3D character pipeline (spec, sources, Blender tools) | `art3d/`; exports in `godot/assets/characters/` |
| Tests | `tests/`, `tests/browser/`; test, engine and live reports go to ignored `work/qa/` |
| Scripts | `scripts/README.md` (index), `pnpm check:scripts` |
| Repeatable workflows | `.agents/skills/` |
| User-facing behaviour description | `docs/product-description/` (start at its `AGENTS.md`) |
