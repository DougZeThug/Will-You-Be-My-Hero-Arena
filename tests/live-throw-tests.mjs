import assert from 'node:assert/strict';
import fs from 'node:fs';

// Play cornhole's live throw clock: the press-to-backswing response, the
// counted release step shared by the rig and the rules, and proof that the
// counted release changes WHEN the bag leaves and nothing about where it
// lands or what it scores.
//
// `fixtures/live-cornhole-outcomes.json` holds AI-vs-AI outcomes generated
// from the code BEFORE the live throw clock existed (marker-fired throws).
const OUTCOMES_BEFORE = JSON.parse(
  fs.readFileSync(
    new URL('./fixtures/live-cornhole-outcomes.json', import.meta.url),
    'utf8',
  ),
).outcomes;
const SEEDS = [
  'outcome-a',
  'outcome-b',
  'outcome-c',
  'outcome-d',
  'outcome-e',
  'arena-lab:keyboard-cornhole:v1',
];

export async function testLiveThrow({ check }) {
  const { LiveThrowClock, LIVE_THROW, LIVE_STEP, takeSwing, mirrorTime } =
      await import('../.test-build/engine/performance/LiveThrowClock.mjs'),
    { underhandMechanics } =
      await import('../.test-build/engine/performance/BodyMechanics.mjs'),
    { performanceProfiles } =
      await import('../.test-build/engine/performance/PerformanceProfiles.mjs'),
    { CharacterPerformanceController } =
      await import('../.test-build/engine/performance/CharacterPerformanceController.mjs'),
    { ArenaSession } =
      await import('../.test-build/engine/core/ArenaSession.mjs'),
    { bindingsFor } =
      await import('../.test-build/engine/input/InputBindings.mjs');

  // The compiler rounds take markers to whole 60 Hz frames (PerformancePoses).
  const takeOf = (id) => {
    const take = underhandMechanics(performanceProfiles[id]),
      frames = Math.round(take.seconds * 60),
      at = (name) => Math.round(take.markers[name] * frames) / 60;
    return {
      take,
      swing: takeSwing(take),
      markers: {
        windup: at('windup'),
        windupPeak: at('windupPeak'),
        equipmentRelease: at('equipmentRelease'),
        finish: at('finish'),
        duration: frames / 60,
      },
    };
  };
  const C = LIVE_THROW;

  for (const id of ['doug', 'dan']) {
    const { swing, markers: m } = takeOf(id),
      make = (sampler = swing) => new LiveThrowClock(m, sampler ?? undefined);
    // The constants describe the shipped takes.
    let top = m.windupPeak;
    for (let t = m.windupPeak; t <= m.equipmentRelease; t += 1 / 240)
      if (swing(t) > swing(top)) top = t;
    check(() =>
      assert.ok(
        Math.abs(top - (m.windupPeak + C.hangSpan)) <= 1 / 60 + 1e-9,
        `${id}: the authored arm stops rising one hang span after windupPeak`,
      ),
    );
    const clock = make();
    check(() =>
      assert.ok(
        clock.entry >= m.windup && clock.entry <= m.windup + C.entrySpan,
        `${id}: the press enters inside the windup`,
      ),
    );
    check(() =>
      assert.ok(
        Math.abs(swing(clock.entry) - C.entrySwing) < 1.5,
        `${id}: the press enters where the arm passes its rest angle`,
      ),
    );
    check(() =>
      assert.equal(make(null).entry, m.windup, 'No sampler: enter at windup'),
    );

    // Press: the arm travels from the first step and tops out on an exact step.
    check(() => assert.equal(clock.press(), clock.entry));
    const rates = [];
    let clip = clock.entry;
    for (let i = 0; i < C.backswingSteps; i++) {
      const step = clock.step();
      rates.push(step.rate);
      for (const op of step.ops) clip += op.advance;
      check(() => assert.ok(step.ops.every((op) => 'advance' in op)));
    }
    check(() =>
      assert.ok(rates[0] > 1, `${id}: the first step already travels`),
    );
    check(() =>
      assert.ok(
        rates.every((r, i) => r > 0 && (i === 0 || r < rates[i - 1])),
        `${id}: the backswing rate is front-loaded and never stops`,
      ),
    );
    check(() =>
      assert.ok(Math.abs(clip - m.windupPeak) < 1e-9, `${id}: top on step 24`),
    );
    check(() => assert.equal(clock.phase, 'hang'));
    // Hang: a slow creep that is still moving on the last step of the longest
    // charge the rules allow, and holds after it.
    let last = 0;
    for (let i = C.backswingSteps; i < C.maxChargeSteps; i++) {
      const step = clock.step();
      last = step.rate;
      check(() => assert.ok(step.rate > 0 && step.rate < 0.1));
    }
    check(() => assert.ok(last > 0));
    check(() =>
      assert.ok(
        Math.abs(clock.clip - (m.windupPeak + C.hangSpan)) < 1e-9,
        `${id}: the creep ends with the authored hang`,
      ),
    );
    check(() =>
      assert.equal(clock.step().rate, 0, 'Past the cap the arm holds'),
    );
    check(() => assert.equal(clock.step().ops.length, 0));

    // Release: every charge length lands the release marker on exactly the
    // counted step, once, and the drive never runs backwards.
    const releaseSteps = {};
    for (let charge = 0; charge <= 140; charge++)
      for (const sampler of [swing, null]) {
        const k = make(sampler);
        let at = k.press();
        for (let i = 0; i < charge; i++)
          for (const op of k.step().ops) at += op.advance;
        const steps = k.release();
        if (sampler) releaseSteps[charge] = steps;
        check(() => assert.ok(Number.isInteger(steps)));
        check(() =>
          assert.ok(
            steps >= C.releaseStepsMin &&
              steps <=
                (charge >= C.backswingSteps
                  ? C.releaseStepsMax
                  : C.earlyStepsMax),
            `${id}: charge ${charge} releases in ${steps} steps`,
          ),
        );
        check(() => assert.equal(k.release(), steps, 'Planning is idempotent'));
        let released = 0,
          entered = 0;
        for (let i = 1; i <= steps; i++) {
          const step = k.step();
          for (const op of step.ops)
            if ('enter' in op) {
              check(() =>
                assert.ok(op.enter > at, 'A re-entry only moves forward'),
              );
              at = op.enter;
              entered++;
            } else {
              check(() => assert.ok(op.advance > 0));
              at += op.advance;
            }
          if (step.release) released++;
          check(() =>
            assert.equal(
              step.release,
              i === steps,
              'Only the last step releases',
            ),
          );
          check(() => assert.equal(k.release(), steps - i));
        }
        check(() => assert.equal(released, 1));
        check(() =>
          assert.ok(
            at >= m.equipmentRelease && at - m.equipmentRelease < 1e-6,
            `${id}: charge ${charge} lands on the release marker (${at})`,
          ),
        );
        check(() =>
          assert.equal(
            entered,
            sampler && charge < C.backswingSteps ? 1 : 0,
            'Only an early release with a sampler re-enters the clip',
          ),
        );
        check(() => assert.equal(k.mirrored, entered === 1));
        // Follow-through: back to exactly authored speed by `finish`.
        let rate = 0,
          guard = 0;
        while (k.active && guard++ < 200) {
          const step = k.step();
          rate = step.rate;
          for (const op of step.ops) at += op.advance;
        }
        check(() => assert.equal(k.phase, 'done'));
        check(() => assert.ok(at >= m.finish));
        check(() => assert.ok(rate > 0.99 && rate < 2.2));
        check(() =>
          assert.equal(k.release(), 0, 'A finished clock has no plan'),
        );
      }
    // A charge held to the ideal (about 1.05 s) and anything longer releases
    // in 12-13 steps; the hung release does not depend on the charge length.
    check(() =>
      assert.ok(
        [12, 13].includes(releaseSteps[63]),
        `${id}: normal charge releases in ${releaseSteps[63]} steps`,
      ),
    );
    check(() =>
      assert.equal(
        new Set(
          Object.entries(releaseSteps)
            .filter(([charge]) => charge >= C.backswingSteps)
            .map(([, steps]) => steps),
        ).size,
        1,
        `${id}: every hung charge releases in the same number of steps`,
      ),
    );
    // From the hang the first drive step spends the rest of the hang and the
    // remaining steps share one rate.
    const hung = make();
    hung.press();
    for (let i = 0; i < 63; i++) hung.step();
    const n = hung.release(),
      drive = Array.from({ length: n }, () => hung.step().rate);
    check(() => assert.ok(drive[0] > drive[1]));
    check(() =>
      assert.ok(
        drive.slice(1, -1).every((r) => Math.abs(r - drive[1]) < 1e-9),
        `${id}: the drive plays at one rate`,
      ),
    );
    check(() => assert.ok(drive[1] > 1 && drive[1] < 1.7));
    // The early-release turn joins equal arm angles.
    const early = make();
    early.press();
    for (let i = 0; i < 5; i++) early.step();
    early.release();
    const turnAt = Math.min(
        Math.max(early.clip, m.windup + C.minBackswing),
        m.windupPeak,
      ),
      turnTo = mirrorTime(swing, turnAt, m);
    check(() =>
      assert.ok(turnTo > m.windupPeak && turnTo < m.equipmentRelease),
    );
    check(() => assert.ok(Math.abs(swing(turnTo) - swing(turnAt)) < 0.5));
    // reset() and an idle clock.
    early.reset();
    check(() => assert.equal(early.active, false));
    check(() => assert.equal(early.release(), 0));
    check(() => assert.deepEqual(early.step().ops, []));
  }
  check(() =>
    assert.throws(
      () =>
        new LiveThrowClock({
          windup: 1,
          windupPeak: 0.5,
          equipmentRelease: 1.3,
          finish: 1.5,
          duration: 2,
        }),
      /out of order/,
    ),
  );

  // --- The controller follows the clock: entry, re-entry, one release. ------
  const doug = takeOf('doug');
  class Runtime {
    clips = new Map(
      [
        'idle',
        'watch',
        'recover',
        'recoverWatch',
        'recoverPositive',
        'recoverNegative',
        'recoverRest',
        'positive',
        'negative',
        'nod',
        'chestTap',
        'underhand',
        'observePrepare',
      ].map((id) => [
        id,
        {
          id,
          native: id,
          duration: id === 'underhand' ? doug.markers.duration : 1,
          layer: id === 'idle' || id.startsWith('observe') ? 'base' : 'action',
          priority: 1,
          fade: 0.16,
          loop: ['idle', 'watch', 'recover'].includes(id),
          phases: [],
          markers:
            id === 'underhand'
              ? ['windup', 'windupPeak', 'equipmentRelease', 'finish'].map(
                  (name) => ({ name, at: doug.markers[name] }),
                )
              : [],
        },
      ]),
    );
    hand = 0;
    evaluate() {}
    attachment() {
      return { x: this.hand++, y: 0, angle: 0 };
    }
    reset() {}
    destroy() {}
  }
  for (const charge of [0, 1, 5, 14, 23, 24, 63, 132, 140]) {
    const controller = new CharacterPerformanceController(
        new Runtime(),
        performanceProfiles.doug,
      ),
      clock = new LiveThrowClock(doug.markers, doug.swing),
      events = [];
    controller.onEvent((e) => events.push(e));
    const id = controller.perform(
      'liveCornholeThrow',
      { objectId: 'held', queue: false },
      clock.press(),
    );
    check(() => assert.notEqual(id, null));
    check(() =>
      assert.equal(
        controller.segmentTime,
        clock.entry,
        'The segment clock starts at the entry time',
      ),
    );
    check(() =>
      assert.ok(
        Math.abs(controller.graph.get('action').time - clock.entry) < 1e-12,
      ),
    );
    const run = () => {
      for (const op of clock.step(controller.segmentTime).ops)
        if ('enter' in op)
          check(() => assert.equal(controller.reenter(id, op.enter), true));
        else controller.advance(op.advance);
    };
    for (let i = 0; i < charge; i++) run();
    check(() => assert.equal(controller.released, false));
    const steps = clock.release();
    for (let i = 1; i <= steps; i++) {
      run();
      check(() =>
        assert.equal(
          controller.released,
          i === steps,
          `Charge ${charge}: the rig releases on counted step ${steps}, not ${i}`,
        ),
      );
    }
    check(() =>
      assert.ok(
        Math.abs(controller.segmentTime - doug.markers.equipmentRelease) < 1e-6,
      ),
    );
    check(() =>
      assert.equal(
        events.filter((e) => e.name === 'OBJECT_RELEASED').length,
        1,
      ),
    );
    check(() =>
      assert.equal(
        controller.reenter(id, doug.markers.finish),
        false,
        'No re-entry after the release',
      ),
    );
    // The take plays out and hands over to the watch segment as in Watch.
    for (let i = 0; i < 200 && controller.segmentClip === 'underhand'; i++)
      if (clock.active) run();
      else controller.advance(LIVE_STEP);
    check(() => assert.equal(controller.segmentClip, 'watch'));
    check(() =>
      assert.deepEqual(
        events.filter((e) => e.name === 'STATE_CHANGED').map((e) => e.state),
        [
          'anticipate',
          'windup',
          'drive',
          'release',
          'followThrough',
          'watchTarget',
        ],
        `Charge ${charge}: the body passes through every throw state in order`,
      ),
    );
    check(() =>
      assert.ok(!events.some((e) => e.name === 'VALIDATION_WARNING')),
    );
    controller.destroy();
  }
  {
    const controller = new CharacterPerformanceController(
      new Runtime(),
      performanceProfiles.doug,
    );
    check(() =>
      assert.equal(
        controller.perform('liveCornholeThrow', { objectId: 'held' }, NaN),
        null,
      ),
    );
    check(() =>
      assert.equal(
        controller.perform('liveCornholeThrow', { objectId: 'held' }, -1),
        null,
      ),
    );
    const id = controller.perform('liveCornholeThrow', { objectId: 'held' });
    check(() => assert.equal(controller.segmentTime, 0, 'No entry: from 0'));
    controller.advance(0.5);
    check(() => assert.equal(controller.reenter(id + 1, 1), false));
    check(() =>
      assert.equal(controller.reenter(id, 0.2), false, 'Never backwards'),
    );
    check(() =>
      assert.equal(controller.reenter(id, doug.markers.duration), false),
    );
    check(() => assert.equal(controller.segmentTime, 0.5));
    controller.destroy();
  }

  // --- Rules: a counted release changes when the bag leaves, never where it
  // lands. ---------------------------------------------------------------
  const config = (seed, ai = true) => ({
    event: 'cornhole',
    seed,
    players: [0, 1].map((i) => ({
      id: 'p' + i,
      cardId: i % 2 ? 'card-dan' : 'card-doug',
      device: ai ? 'ai' : 'touch',
      bindings: bindingsFor(i),
    })),
    options: { movement: 'lanes' },
  });
  // What CharacterPresentation does for a performance rig, without Phaser:
  // one clock per character, pressed by the charge, planned by the rules.
  const withLiveClock = (session) => {
    const clocks = session.characters.map((c, i) => {
      const { markers, swing } = takeOf(i % 2 ? 'dan' : 'doug'),
        clock = new LiveThrowClock(markers, swing),
        log = { planned: [], releasedAt: [] };
      c.planThrowRelease = () => {
        if (!clock.charging) clock.press();
        const steps = clock.release() || LIVE_THROW.releaseStepsMin;
        log.planned.push(steps);
        return steps;
      };
      c.attach({
        can: () => false,
        perform: () => false,
        update: () => {
          if (c.substate === 'charging' && !clock.active) clock.press();
          if (clock.charging && !['charging', 'throwing'].includes(c.substate))
            clock.reset();
          if (clock.active && clock.step().release)
            log.releasedAt.push(session.time);
        },
      });
      return log;
    });
    return clocks;
  };
  const play = (seed, counted) => {
    const s = new ArenaSession(config(seed)),
      clocks = counted ? withLiveClock(s) : [],
      landings = [],
      launches = [];
    let had = false,
      frames = 0;
    while (!s.snapshot().finished && frames++ < 6000) {
      s.advance(1 / 60);
      const f = s.event.flight;
      if (f && !had) {
        landings.push([
          f.owner,
          +f.target.x.toFixed(6),
          +f.target.y.toFixed(6),
        ]);
        launches.push(s.time);
      }
      had = !!f;
    }
    const result = {
      scores: s.characters.map((c) => c.score),
      landings,
      bags: s.event.bags.map((b) => [
        b.owner,
        +b.x.toFixed(6),
        +b.y.toFixed(6),
        b.points,
      ]),
      seconds: +s.time.toFixed(4),
    };
    s.destroy();
    return { result, clocks, launches };
  };
  for (const seed of SEEDS) {
    const before = OUTCOMES_BEFORE[seed],
      marker = play(seed, false),
      counted = play(seed, true);
    check(() =>
      assert.deepEqual(
        marker.result,
        before,
        `${seed}: marker-fired throws (puppet rigs, headless) are unchanged`,
      ),
    );
    for (const key of ['scores', 'landings', 'bags'])
      check(() =>
        assert.deepEqual(
          counted.result[key],
          before[key],
          `${seed}: a counted release leaves ${key} identical`,
        ),
      );
    check(() =>
      assert.ok(
        counted.result.seconds < before.seconds,
        `${seed}: only the time each bag leaves changes`,
      ),
    );
    // The bag launches on exactly the step the clock's release marker lands.
    const released = counted.clocks
      .flatMap((c) => c.releasedAt)
      .sort((a, b) => a - b);
    check(() => assert.equal(released.length, 8));
    check(() =>
      assert.deepEqual(
        counted.launches.map((t) => +t.toFixed(6)),
        released.map((t) => +t.toFixed(6)),
        `${seed}: every bag leaves on its rig's release step`,
      ),
    );
    check(() =>
      assert.ok(
        counted.clocks
          .flatMap((c) => c.planned)
          .every((n) => n >= 12 && n <= 18),
      ),
    );
  }

  // A human release: the bag is in flight exactly `steps` character updates
  // after the release input, whichever route released it.
  const human = (hold, hook) => {
    const s = new ArenaSession(config('counted-human', false));
    for (let i = 0; i < 96; i++) s.advance(1 / 60);
    const c = s.characters[0];
    if (hook) c.planThrowRelease = hook;
    s.inject('p0', 'charge', 1);
    for (let i = 0; i < hold && c.substate !== 'throwing'; i++)
      s.advance(1 / 60);
    // A held charge the rules released by themselves is already throwing.
    const auto = c.substate === 'throwing';
    s.inject('p0', 'charge', 0);
    // Otherwise this step processes the release input (counted step 1).
    if (!auto) s.advance(1 / 60);
    let toFlight = 0;
    while (c.substate !== 'flight' && toFlight++ < 400) s.advance(1 / 60);
    const out = { toFlight, auto, target: { ...s.event.flight.target } };
    s.destroy();
    return out;
  };
  for (const steps of [1, 12, 13, 18]) {
    const key = human(40, () => steps);
    // The release input is processed in the step that sets `throwing`; that
    // step's character update is counted step 1.
    check(() =>
      assert.equal(
        key.toFlight,
        steps - 1,
        `Key-up: flight on counted step ${steps}`,
      ),
    );
    const auto = human(400, () => steps);
    check(() => assert.equal(auto.auto, true, 'The held charge auto-releases'));
    // The rules release after the characters' update, so the next update is
    // counted step 1.
    check(() =>
      assert.equal(
        auto.toFlight,
        steps,
        `Auto-release: flight on counted step ${steps}`,
      ),
    );
  }
  // No hook, or a hook that declines: the clip marker fires the throw
  // (0.44 of the precision clip, about 0.3 s) and the landing is the same.
  const markerFired = human(40),
    declined = human(40, () => undefined),
    counted = human(40, () => 12);
  check(() =>
    assert.ok(
      markerFired.toFlight >= 17 && markerFired.toFlight <= 21,
      `The clip marker fires the throw (${markerFired.toFlight} steps)`,
    ),
  );
  check(() => assert.equal(declined.toFlight, markerFired.toFlight));
  check(() =>
    assert.equal(human(40, () => NaN).toFlight, markerFired.toFlight),
  );
  check(() =>
    assert.deepEqual(
      counted.target,
      markerFired.target,
      'The landing is decided at the release input, not at the launch step',
    ),
  );
  // --- The bag carries the hand's speed out of the release (display only). --
  {
    const { flightProgress, flightPosition, launchPace, LAUNCH_PACE_MAX } =
      await import('../.test-build/engine/events/precision/PrecisionPhysics.mjs');
    const flight = {
      id: 'f',
      owner: 'p0',
      origin: { x: 295, y: 459 },
      target: { x: 980, y: 544 },
      age: 0,
      duration: 0.88,
      arc: 66,
      spin: 0.6,
    };
    for (const pace of [1, 1.5, 2.2, 3, 4, LAUNCH_PACE_MAX]) {
      check(() => assert.equal(flightProgress(0, pace), 0));
      check(() => assert.ok(Math.abs(flightProgress(1, pace) - 1) < 1e-12));
      check(() =>
        assert.ok(
          Math.abs(flightProgress(1e-6, pace) / 1e-6 - pace) < 1e-3,
          'The first step leaves at the launch pace',
        ),
      );
      let last = 0,
        slope = Infinity;
      for (let i = 1; i <= 200; i++) {
        const u = flightProgress(i / 200, pace),
          d = (u - last) * 200;
        check(() =>
          assert.ok(d > 0.2, `Pace ${pace}: never stalls or reverses`),
        );
        check(() =>
          assert.ok(d <= slope + 1e-9, `Pace ${pace}: never speeds up again`),
        );
        slope = d;
        last = u;
      }
      // Same path, same landing and landing time: only the pace changes.
      const paced = { ...flight, launch: pace };
      for (const age of [0, 0.88]) {
        const a = flightPosition({ ...flight, age }),
          b = flightPosition({ ...paced, age });
        check(() => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-9));
      }
    }
    for (let i = 0; i <= 50; i++)
      check(() => assert.equal(flightProgress(i / 50, 1), i / 50));
    // The pace follows the hand along the path's first direction, clamped.
    const even = Math.hypot(685, 85 - Math.PI * 66) / (0.88 * 60);
    check(() =>
      assert.ok(Math.abs(launchPace(flight, { x: 0, y: 0 }) - 1) < 1e-12),
    );
    check(() => assert.equal(launchPace(flight, { x: -30, y: 0 }), 1));
    check(() =>
      assert.equal(launchPace(flight, { x: 500, y: -80 }), LAUNCH_PACE_MAX),
    );
    check(() => assert.equal(launchPace(flight, { x: NaN, y: 0 }), 1));
    const along = launchPace(flight, { x: 25, y: -21 });
    check(() => assert.ok(along > 1.8 && along < 2.6 && along < 33 / even));
  }
  // A counted throw with a hand velocity paces its flight; without one (and
  // for every marker-fired throw) the flight is exactly as it always was.
  {
    const run = (velocity) => {
      const s = new ArenaSession(config('counted-pace', false));
      for (let i = 0; i < 96; i++) s.advance(1 / 60);
      const c = s.characters[0];
      c.planThrowRelease = () => 12;
      if (velocity) c.throwHandVelocity = () => velocity;
      s.inject('p0', 'charge', 1);
      for (let i = 0; i < 63; i++) s.advance(1 / 60);
      s.inject('p0', 'charge', 0);
      const path = [];
      let guard = 0;
      while (c.substate !== 'result' && guard++ < 200) {
        s.advance(1 / 60);
        const bag = s
          .snapshot()
          .objects.find((o) => o.id.startsWith('live-bag'));
        if (bag && c.substate === 'flight') path.push([bag.x, bag.y]);
      }
      const out = {
        path,
        launch: undefined,
        bags: s.event.bags.map((b) => [b.x, b.y, b.points]),
        time: s.time,
      };
      s.destroy();
      return out;
    };
    const even = run(),
      paced = run({ x: 25, y: -21 });
    check(() =>
      assert.deepEqual(paced.bags, even.bags, 'Same landing and score'),
    );
    check(() => assert.equal(paced.time, even.time, 'Same landing time'));
    check(() => assert.equal(paced.path.length, even.path.length));
    // On its launch step the bag is still in the hand (the flight origin).
    check(() => assert.deepEqual(paced.path[0], even.path[0]));
    const step = (p) => Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
    check(() =>
      assert.ok(
        step(paced.path) > step(even.path) * 1.8,
        'The paced bag leaves faster than the even pace',
      ),
    );
    check(() =>
      assert.ok(
        paced.path.every((p, i) => i === 0 || p[0] > paced.path[i - 1][0]),
      ),
    );
  }
  // A count can never outlast the watchdog that guards a markerless clip.
  check(() => assert.equal(human(40, () => 10000).toFlight, 59));
  // Precision mode is latched at the release input with the window: one that
  // runs out between the release and the launch still narrows the scatter,
  // exactly as one that is still running does.
  const precise = (wait, activate = true) => {
    const s = new ArenaSession(config('counted-precision', false));
    for (let i = 0; i < 96; i++) s.advance(1 / 60);
    const c = s.characters[0];
    c.planThrowRelease = () => 12;
    if (activate) {
      s.inject('p0', 'modifierRight', 1);
      s.advance(1 / 60);
      s.inject('p0', 'modifierRight', 0);
    } else s.advance(1 / 60);
    const on = c.abilities.enabled('precisionMode', s.time);
    for (let i = 0; i < wait; i++) s.advance(1 / 60);
    s.inject('p0', 'charge', 1);
    for (let i = 0; i < 40; i++) s.advance(1 / 60);
    s.inject('p0', 'charge', 0);
    s.advance(1 / 60);
    const atRelease = c.abilities.enabled('precisionMode', s.time);
    let guard = 0;
    while (c.substate !== 'flight' && guard++ < 60) s.advance(1 / 60);
    const out = {
      on,
      atRelease,
      atLaunch: c.abilities.enabled('precisionMode', s.time),
      // Rounded: the session clock sums 1/60 steps, so the power differs in
      // its last bits between runs of different length.
      target: [
        +s.event.flight.target.x.toFixed(6),
        +s.event.flight.target.y.toFixed(6),
      ],
    };
    s.destroy();
    return out;
  };
  const expiring = precise(134),
    running = precise(10),
    plain = precise(10, false);
  check(() => assert.equal(expiring.on, true));
  check(() =>
    assert.deepEqual(
      [expiring.atRelease, expiring.atLaunch],
      [true, false],
      'Precision mode runs out between the release and the launch',
    ),
  );
  check(() =>
    assert.deepEqual([running.atRelease, running.atLaunch], [true, true]),
  );
  check(() =>
    assert.deepEqual(
      expiring.target,
      running.target,
      'The scatter is the one precision mode gave at the release',
    ),
  );
  check(() => assert.notDeepEqual(plain.target, running.target));
  // A pause during the counted steps holds the count with the clock.
  {
    const s = new ArenaSession(config('counted-pause', false));
    for (let i = 0; i < 96; i++) s.advance(1 / 60);
    const c = s.characters[0];
    c.planThrowRelease = () => 12;
    s.inject('p0', 'charge', 1);
    for (let i = 0; i < 40; i++) s.advance(1 / 60);
    s.inject('p0', 'charge', 0);
    for (let i = 0; i < 5; i++) s.advance(1 / 60);
    check(() => assert.equal(c.substate, 'throwing'));
    s.pause();
    for (let i = 0; i < 120; i++) s.advance(1 / 60);
    check(() => assert.equal(c.substate, 'throwing', 'Paused: no launch'));
    s.pause(false);
    let more = 0;
    while (c.substate !== 'flight' && more++ < 60) s.advance(1 / 60);
    check(() => assert.equal(more, 7, 'The count resumes where it stopped'));
    s.destroy();
  }
}
