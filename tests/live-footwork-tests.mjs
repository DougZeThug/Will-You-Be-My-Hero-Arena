import assert from 'node:assert/strict';

// Play cornhole footwork: the rules slide the thrower along the throwing line
// at 35 px/s; LiveStepGait plants and swings the ankle targets under it so a
// planted foot never slides.
export async function testLiveFootwork({ check }) {
  const { LiveStepGait, LIVE_GAIT } =
    await import('../.test-build/engine/performance/LiveStepGait.mjs');
  // Doug's stance in stage px (the back foot is L, the front foot R).
  const HOME = { L: -36.76, R: 22.74 },
    SPEED = 35 / 60,
    gap = HOME.R - HOME.L;
  // Drive a gait along a body path and record what the feet did.
  const run = (path, start = 215) => {
    const gait = new LiveStepGait(start, HOME),
      log = [];
    let x = start;
    for (const move of path) {
      x += move;
      gait.step(x);
      log.push({
        x,
        L: { ...gait.feet.L, planted: gait.planted('L') },
        R: { ...gait.feet.R, planted: gait.planted('R') },
        offsets: gait.offsets(),
        settled: gait.settled,
      });
    }
    return { gait, log };
  };
  const repeat = (value, n) => Array.from({ length: n }, () => value);
  const invariants = (log, label) => {
    let swings = { L: 0, R: 0 };
    for (let i = 1; i < log.length; i++) {
      const a = log[i - 1],
        b = log[i];
      for (const side of ['L', 'R']) {
        // A foot that is down on two consecutive steps has not moved at all.
        if (a[side].planted && b[side].planted)
          check(() =>
            assert.equal(
              b[side].x,
              a[side].x,
              `${label}: planted foot ${side} slid on step ${i}`,
            ),
          );
        if (a[side].planted && !b[side].planted) swings[side]++;
        check(() =>
          assert.ok(
            Math.abs(b[side].x - a[side].x) < 4,
            `${label}: foot ${side} jumped on step ${i}`,
          ),
        );
        check(() =>
          assert.ok(b[side].lift >= 0 && b[side].lift <= LIVE_GAIT.lift + 1e-9),
        );
        if (b[side].planted) check(() => assert.equal(b[side].lift, 0));
        // The offset the rig receives puts the ankle exactly on the plant.
        check(() =>
          assert.ok(
            Math.abs(b.x + HOME[side] + b.offsets[side].x - b[side].x) < 1e-9,
          ),
        );
      }
      check(() =>
        assert.ok(
          b.L.planted || b.R.planted,
          `${label}: one foot is always down (step ${i})`,
        ),
      );
      // A shuffle: the feet keep their stance order and never cross.
      check(() =>
        assert.ok(
          b.R.x - b.L.x > gap - 20 && b.R.x - b.L.x < gap + 20,
          `${label}: stance width ${(b.R.x - b.L.x).toFixed(1)} on step ${i}`,
        ),
      );
    }
    return swings;
  };

  // Standing still never steps and reports zeros (the rig stays in its stance).
  const still = run(repeat(0, 120));
  check(() =>
    assert.ok(
      still.log.every(
        (s) =>
          s.settled &&
          Math.abs(s.offsets.L.x) < 1e-9 &&
          Math.abs(s.offsets.R.x) < 1e-9 &&
          s.offsets.L.lift === 0 &&
          s.offsets.R.lift === 0,
      ),
    ),
  );

  for (const dir of [1, -1]) {
    const label = dir > 0 ? 'forward' : 'backward',
      walk = run([...repeat(dir * SPEED, 150), ...repeat(0, 80)]),
      swings = invariants(walk.log, label);
    check(() =>
      assert.ok(swings.L >= 3 && swings.R >= 3, `${label}: both feet step`),
    );
    check(() =>
      assert.ok(Math.abs(swings.L - swings.R) <= 1, `${label}: feet alternate`),
    );
    // The foot that leads the way steps first, on the first moving step.
    const first = dir > 0 ? 'R' : 'L';
    check(() => assert.equal(walk.log[1][first].planted, false));
    check(() =>
      assert.equal(walk.log[1][first === 'R' ? 'L' : 'R'].planted, true),
    );
    // While travelling, every planted foot stays within a short reach of its
    // stance (the body never leaves a foot far behind).
    check(() =>
      assert.ok(
        walk.log
          .slice(0, 150)
          .every((s) =>
            ['L', 'R'].every((side) => Math.abs(s.offsets[side].x) < 14),
          ),
      ),
    );
    // Stopping: the feet close to the stance within two short steps and then
    // stay put.
    const stopped = walk.log.slice(150);
    const settledAt = stopped.findIndex((s) => s.settled);
    check(() =>
      assert.ok(
        settledAt >= 0 && settledAt <= 45,
        `${label}: settled ${settledAt} steps after the stop`,
      ),
    );
    check(() => assert.ok(stopped.slice(settledAt).every((s) => s.settled)));
    const end = stopped.at(-1);
    for (const side of ['L', 'R'])
      check(() =>
        assert.ok(Math.abs(end.offsets[side].x) <= LIVE_GAIT.tolerance),
      );
    check(() =>
      assert.deepEqual(
        [end.L.x, end.R.x],
        [stopped[settledAt].L.x, stopped[settledAt].R.x],
        `${label}: settled feet do not move again`,
      ),
    );
  }

  // Reversals, a stop mid-swing and a wall (the body stops while the move is
  // still held) keep every invariant.
  invariants(
    run([
      ...repeat(SPEED, 20),
      ...repeat(-SPEED, 7),
      ...repeat(SPEED, 33),
      ...repeat(0, 9),
      ...repeat(-SPEED, 50),
      ...repeat(0, 3),
      ...repeat(SPEED, 3),
      ...repeat(0, 60),
    ]).log,
    'mixed',
  );
  const mixedEnd = run([
    ...repeat(SPEED, 20),
    ...repeat(-SPEED, 7),
    ...repeat(0, 60),
  ]);
  check(() => assert.equal(mixedEnd.log.at(-1).settled, true));

  // Drawn between two fixed steps: a planted foot is at the same world x for
  // any alpha and any drawn body position; a swinging foot is interpolated.
  {
    const { gait } = run(repeat(SPEED, 8));
    const before = { L: gait.feet.L.x, R: gait.feet.R.x },
      wasLift = gait.feet.R.lift,
      x0 = gait.x;
    gait.step(x0 + SPEED);
    check(() => assert.equal(gait.planted('L'), true));
    check(() => assert.equal(gait.planted('R'), false));
    for (const alpha of [0, 0.25, 0.5, 1])
      for (const drawn of [x0, x0 + SPEED * alpha, x0 + SPEED]) {
        const o = gait.offsets(drawn, alpha);
        check(() =>
          assert.ok(
            Math.abs(drawn + HOME.L + o.L.x - before.L) < 1e-9,
            'A planted foot stays put wherever the body is drawn',
          ),
        );
        check(() =>
          assert.ok(
            Math.abs(
              drawn +
                HOME.R +
                o.R.x -
                (before.R + (gait.feet.R.x - before.R) * alpha),
            ) < 1e-9,
          ),
        );
        check(() =>
          assert.ok(
            Math.abs(
              o.R.lift - (wasLift + (gait.feet.R.lift - wasLift) * alpha),
            ) < 1e-9,
          ),
        );
      }
  }

  // A body that is placed somewhere else takes its feet with it.
  {
    const { gait } = run(repeat(SPEED, 30));
    gait.step(gait.x + 120);
    check(() => assert.equal(gait.settled, true));
    const placed = gait.offsets();
    check(() =>
      assert.ok(
        ['L', 'R'].every(
          (side) => Math.abs(placed[side].x) < 1e-9 && placed[side].lift === 0,
        ),
      ),
    );
    gait.step(NaN);
    check(() => assert.ok(Number.isFinite(gait.x)));
  }
}
