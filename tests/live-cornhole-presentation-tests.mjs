import assert from 'node:assert/strict';
import fs from 'node:fs';

// Play cornhole through the real CharacterPresentation, performance
// controller and rules, without a browser: the rig lets go on exactly the
// step the rules launch the bag, outcomes match the fixtures generated before
// the live throw clock existed, and the feet are planted in the world while
// the rules slide the body. Phaser is stubbed by the resolve hook that
// `presentation-reduced-motion-tests.mjs` registers, so this runs after it.
const OUTCOMES_BEFORE = JSON.parse(
  fs.readFileSync(
    new URL('./fixtures/live-cornhole-outcomes.json', import.meta.url),
    'utf8',
  ),
).outcomes;

export async function testLiveCornholePresentation({ check }) {
  const { CharacterPresentation } =
      await import('../.test-build/engine/characters/CharacterPresentation.mjs'),
    { CharacterPerformanceController } =
      await import('../.test-build/engine/performance/CharacterPerformanceController.mjs'),
    { takeSwing, LIVE_THROW } =
      await import('../.test-build/engine/performance/LiveThrowClock.mjs'),
    { underhandMechanics } =
      await import('../.test-build/engine/performance/BodyMechanics.mjs'),
    { performanceProfiles } =
      await import('../.test-build/engine/performance/PerformanceProfiles.mjs'),
    { ArenaSession } =
      await import('../.test-build/engine/core/ArenaSession.mjs'),
    { bindingsFor } =
      await import('../.test-build/engine/input/InputBindings.mjs');

  // Phaser game objects: only what CharacterPresentation calls.
  const chainable = () => {
    const o = { x: 0, y: 0 };
    for (const m of [
      'setScale',
      'setDepth',
      'setAlpha',
      'setVisible',
      'setDisplaySize',
      'setStrokeStyle',
      'clear',
      'lineStyle',
      'strokeRect',
      'destroy',
      'add',
    ])
      o[m] = () => o;
    o.setPosition = (x, y) => Object.assign(o, { x, y });
    // The stub rig answers its sockets in world space already.
    o.getWorldTransformMatrix = () => ({
      transformPoint: (x, y) => ({ x, y }),
    });
    return o;
  };
  const scene = {
    add: Object.fromEntries(
      ['container', 'ellipse', 'graphics', 'rectangle', 'image'].map((kind) => [
        kind,
        () => chainable(),
      ]),
    ),
  };
  const loaded = { cardKey: 'card:0', key: 'character:0', asset: {} };
  const STANCE = { L: -36.76, R: 22.74 };

  // A performance runtime with the character's real take timing and no
  // drawing. The compiler rounds take markers to 60 Hz frames.
  const runtimeFor = (id) => {
    const take = underhandMechanics(performanceProfiles[id]),
      frames = Math.round(take.seconds * 60),
      names = ['windup', 'windupPeak', 'equipmentRelease', 'finish', 'holdEnd'];
    return {
      take,
      runtime: {
        clips: new Map(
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
          ].map((clip) => [
            clip,
            {
              id: clip,
              native: clip,
              duration: clip === 'underhand' ? frames / 60 : 1,
              layer:
                clip === 'idle' || clip.startsWith('observe')
                  ? 'base'
                  : 'action',
              priority: 1,
              fade: 0.16,
              loop: ['idle', 'watch', 'recover'].includes(clip),
              phases: [],
              markers:
                clip === 'underhand'
                  ? names.map((name) => ({
                      name,
                      at: Math.round(take.markers[name] * frames) / 60,
                    }))
                  : [],
            },
          ]),
        ),
        evaluate() {},
        attachment: () => ({ x: 0, y: 0, angle: 0 }),
        reset() {},
        destroy() {},
      },
    };
  };

  // A session whose characters are presented exactly as LiveArenaScene does.
  const stage = (seed, ai = true) => {
    const session = new ArenaSession({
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
    const actors = session.characters.map((c, i) => {
      const id = i % 2 ? 'dan' : 'doug',
        { take, runtime } = runtimeFor(id),
        performance = new CharacterPerformanceController(
          runtime,
          performanceProfiles[id],
        ),
        log = { released: [], feet: [], swoosh: [], states: [] };
      performance.onEvent((e) => {
        if (e.name === 'OBJECT_RELEASED') log.released.push(session.time);
        if (e.name === 'STATE_CHANGED') log.states.push(e.state);
      });
      const rig = {
        root: chainable(),
        backend: 'test-performance',
        performance,
        live: {
          throwSwing: takeSwing(take),
          stance: STANCE,
          setFeet: (feet, present) =>
            log.feet.push({
              feet: structuredClone(feet),
              present: !!present,
              x: c.body.x,
              time: session.time,
            }),
          setSwoosh: (on) => log.swoosh.push(on),
        },
        apply() {},
        socket: () => ({ x: c.body.x + 60, y: c.body.y - 160 }),
        destroy() {},
      };
      const presentation = new CharacterPresentation(
        scene,
        loaded,
        c,
        i,
        { preload() {}, create: () => rig },
        false,
      );
      return { c, performance, presentation, log };
    });
    const step = (n = 1) => {
      for (let i = 0; i < n; i++) {
        session.advance(1 / 60);
        for (const a of actors) a.presentation.update(session.time, 1, 0);
      }
    };
    return { session, actors, step };
  };

  // --- A whole AI match: same outcomes, every bag on its rig's release. ----
  for (const seed of ['outcome-a', 'arena-lab:keyboard-cornhole:v1']) {
    const { session, actors, step } = stage(seed),
      landings = [],
      launches = [];
    let had = false,
      frames = 0;
    while (!session.snapshot().finished && frames++ < 6000) {
      step();
      const f = session.event.flight;
      if (f && !had) {
        landings.push([
          f.owner,
          +f.target.x.toFixed(6),
          +f.target.y.toFixed(6),
        ]);
        launches.push([f.owner, +session.time.toFixed(6)]);
      }
      had = !!f;
    }
    const before = OUTCOMES_BEFORE[seed];
    check(() =>
      assert.deepEqual(
        session.characters.map((c) => c.score),
        before.scores,
        `${seed}: the presented match scores as before`,
      ),
    );
    check(() =>
      assert.deepEqual(landings, before.landings, `${seed}: same landings`),
    );
    check(() =>
      assert.deepEqual(
        session.event.bags.map((b) => [
          b.owner,
          +b.x.toFixed(6),
          +b.y.toFixed(6),
          b.points,
        ]),
        before.bags,
        `${seed}: same board`,
      ),
    );
    check(() => assert.ok(session.time < before.seconds));
    check(() =>
      assert.deepEqual(
        launches,
        actors
          .flatMap((a) =>
            a.log.released.map((time) => [a.c.id, +time.toFixed(6)]),
          )
          .sort((a, b) => a[1] - b[1]),
        `${seed}: every bag leaves on the step its rig's hand lets go`,
      ),
    );
    for (const a of actors) {
      check(() => assert.equal(a.log.released.length, 4));
      check(() => assert.deepEqual(a.log.swoosh, [false]));
      // Each throw passes through the body states in order (no skipped or
      // repeated state, no forced cancel).
      const throws = a.log.states.join(' ').split('anticipate').slice(1);
      check(() => assert.equal(throws.length, 4));
      for (const states of throws)
        check(() =>
          assert.ok(
            states
              .trim()
              .startsWith('windup drive release followThrough watchTarget'),
            `${seed}: throw states: ${states}`,
          ),
        );
    }
    session.destroy();
  }

  // --- A human: charge lengths, the auto-release and an abandoned charge. --
  const human = (hold) => {
    const { session, actors, step } = stage('presented-human', false),
      doug = actors[0];
    step(96);
    session.inject('p0', 'charge', 1);
    let held = 0;
    while (held < hold && doug.c.substate !== 'throwing') {
      step();
      held++;
    }
    const auto = doug.c.substate === 'throwing';
    session.inject('p0', 'charge', 0);
    if (!auto) step();
    let toFlight = 0;
    while (doug.c.substate !== 'flight' && toFlight++ < 200) step();
    const out = {
      auto,
      // Steps of the drive: the step that processed the release input is
      // the first; after the rules' own release it is the next step.
      steps: auto ? toFlight : toFlight + 1,
      flightAt: session.time,
      releasedAt: doug.log.released.at(-1),
      session,
      doug,
      step,
    };
    return out;
  };
  const stepsByHold = {};
  for (const hold of [1, 5, 14, 23, 24, 63, 100, 400]) {
    const t = human(hold);
    stepsByHold[hold] = t.steps;
    check(() =>
      assert.equal(
        t.releasedAt,
        t.flightAt,
        `Hold ${hold}: the hand lets go on the launch step`,
      ),
    );
    check(() =>
      assert.ok(
        t.steps >= LIVE_THROW.releaseStepsMin &&
          t.steps <= LIVE_THROW.earlyStepsMax,
        `Hold ${hold}: ${t.steps} steps`,
      ),
    );
    check(() => assert.equal(t.auto, hold === 400));
    t.session.destroy();
  }
  // A charge held into the hang releases in 12 steps (0.2 s), and so does
  // the rules' own release of a charge held to the end.
  check(() => assert.equal(stepsByHold[63], 12));
  check(() => assert.equal(stepsByHold[100], 12));
  check(() => assert.equal(stepsByHold[400], 12));
  check(() => assert.ok(stepsByHold[1] > stepsByHold[63]));

  // The press moves the take on its first step: no settle before the swing.
  {
    const { session, actors, step } = stage('presented-press', false),
      doug = actors[0];
    step(96);
    check(() => assert.equal(doug.performance.state, 'idle'));
    session.inject('p0', 'charge', 1);
    step();
    check(() => assert.equal(doug.c.substate, 'charging'));
    const entered = doug.performance.segmentTime;
    check(() =>
      assert.ok(
        entered > 0.4,
        `The take is entered in its windup (${entered})`,
      ),
    );
    step();
    check(() =>
      assert.ok(
        doug.performance.segmentTime - entered > 1 / 60,
        'The backswing plays faster than authored from its first steps',
      ),
    );
    // An abandoned charge (pause) lets go of the swing; the next charge
    // starts a fresh one.
    step(20);
    session.pause(true);
    session.pause(false);
    step(2);
    check(() => assert.equal(doug.c.substate, 'aiming'));
    check(() => assert.equal(doug.performance.state, 'idle'));
    check(() => assert.equal(doug.log.released.length, 0));
    session.inject('p0', 'charge', 1);
    step(40);
    session.inject('p0', 'charge', 0);
    step(12);
    check(() => assert.equal(doug.c.substate, 'flight'));
    check(() => assert.equal(doug.log.released.length, 1));
    session.destroy();
  }

  // --- Footwork: planted feet stay put in the world while the body slides. --
  {
    const { session, actors, step } = stage('presented-feet', false),
      doug = actors[0];
    step(96);
    const from = doug.c.body.x;
    session.inject('p0', 'move', { x: 1, y: 0 });
    step(60);
    // Charging does not stop the feet; the arm starts on the press.
    session.inject('p0', 'charge', 1);
    step(30);
    check(() => assert.equal(doug.c.substate, 'charging'));
    check(() => assert.ok(doug.performance.segmentTime > 0.6));
    session.inject('p0', 'move', { x: 0, y: 0 });
    session.inject('p0', 'charge', 0);
    step(60);
    check(() =>
      assert.ok(doug.c.body.x - from > 45, 'The rules moved the body'),
    );
    const drawn = doug.log.feet.filter((f) => f.present);
    check(() => assert.ok(drawn.length > 150));
    let lifted = 0,
      plantedFrames = 0;
    for (const side of ['L', 'R']) {
      for (let i = 1; i < drawn.length; i++) {
        const a = drawn[i - 1],
          b = drawn[i],
          world = (f) => f.x + STANCE[side] + f.feet[side].x;
        if (b.feet[side].lift > 0.5) lifted++;
        // Down on both frames: the drawn ankle target has not moved in the
        // world, wherever the rules put the body.
        if (a.feet[side].lift === 0 && b.feet[side].lift === 0) {
          plantedFrames++;
          check(() =>
            assert.ok(
              Math.abs(world(b) - world(a)) < 1e-9,
              `Foot ${side} slid ${world(b) - world(a)} px at ${b.time}`,
            ),
          );
        }
      }
    }
    check(() => assert.ok(lifted > 40, 'Both feet took steps'));
    check(() => assert.ok(plantedFrames > 150));
    // After the body stops the feet come back under it.
    const last = drawn.at(-1);
    for (const side of ['L', 'R'])
      check(() =>
        assert.ok(
          Math.abs(last.feet[side].x) <= 3 && last.feet[side].lift === 0,
        ),
      );
    session.destroy();
  }
}
