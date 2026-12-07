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
node prototype/character-lab/matched/capture.mjs [overlay floor turn sheet] [--c=doug,dan,both]
```

Step E (derived overlap layers and one reach) was not attempted: it is gated on the neutral
turn passing, and the per-foot landing check does not pass as written (the ready art stands
in a wide front stance, the profile in a stride, so each foot lands 10-17 px from where it
was at game scale). `reach.ts` is the empty slot for it.
