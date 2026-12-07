# Matched views: ready art against the owner's new profile drawings (review proof)

Review only. Nothing here is imported by the shipped game and no shipped asset is changed.
The drawings in `source-art/doug-matched-views/` and `source-art/dan-matched-views/` are
byte-preserved (see their `SHA256SUMS`); nothing has been cut, inpainted or resampled on disk.

- `marks.json`: hand-marked landmark rows, foot contacts and joints in source pixels.
  Joints inside the silhouette are estimates read from the drawn anatomy.
- `measure.mjs` -> `rigs/<id>/matched/landmarks.json`: root, joints, rows as fractions of
  standing height (alpha >= 128 boxes), differences between the views, foot landing.
- `matched.html` / `main.ts`: floor-line preview, landmark overlay and the paper-flip turn at
  the shipped Play scale (ready art 218 px tall on floor line y=455 of the 908x511 capture),
  using the game's own `viewWidths` curve and `VIEW_TURN_SECONDS` (0.22 s), one view visible
  at a time, no crossfade.
- `capture.mjs`: deterministic 60 Hz frame captures into the git-ignored `work/qa/matched/`.

```
node prototype/character-lab/matched/measure.mjs
node prototype/character-lab/matched/capture.mjs [overlay floor turn sheet reach] [--c=doug,dan,both]
```

Step E (after the Lead ruled the neutral turn passed): `cut.mjs` + `cut.json` cut DERIVED
overlap layers into `rigs/<id>/matched/pieces/` (see the README there for exactly what is
invented), and `reach.ts` poses them as rigid pieces on joints for one reach: the near arm
raises forward to shoulder height and returns, with a slight lean and weight shift and both
feet planted (two-bone legs to the fixed ankles). The cream border is regenerated every frame
from the posed silhouette. One attempt per character; not tuned further.

```
node prototype/character-lab/matched/cut.mjs
node prototype/character-lab/matched/capture.mjs reach [--c=doug,dan]
```
