import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
export async function testMotionV3({ check }) {
  const { matchStride, gaitSupport } =
    await import('../.test-build/lab/human-motion/motion/StrideMatcher.mjs');
  const { MotionContacts } =
    await import('../.test-build/lab/human-motion/motion/MotionContacts.mjs');
  const { AttachmentManager } =
    await import('../.test-build/engine/equipment/AttachmentManager.mjs');
  const clips = [
    ['walk', 76, 1.05],
    ['jog', 112, 0.84],
    ['run', 143, 0.73],
    ['sprint', 170, 0.66],
  ].map(([id, stride, duration]) => ({
    id,
    stride,
    duration,
    gait: { stance: 0.43 },
  }));
  for (const scale of [0.7, 1, 1.02])
    for (let speed = 25; speed <= 230; speed += 5) {
      const fit = matchStride(speed, clips, scale);
      check(() =>
        assert.ok(fit.error < 1e-6, 'Feasible speed must match cycle travel'),
      );
      check(() =>
        assert.ok(
          fit.rate >= 0.5 &&
            fit.rate <= 1.18 &&
            fit.reachScale >= 0.35 &&
            fit.reachScale <= 1.18,
        ),
      );
    }
  check(() => assert.deepEqual(gaitSupport(0.45, 0.43), []));
  check(() => assert.deepEqual(gaitSupport(0.55, 0.43), ['left']));
  check(() => assert.deepEqual(gaitSupport(0.05, 0.6), ['right', 'left']));
  const contacts = new MotionContacts();
  const event = (name, time, foot) => ({
    name,
    time,
    foot,
    at: 0,
    cycle: 0,
    clip: 'test',
  });
  contacts.update(
    0.01,
    [event('land', 1), event('footPlant', 1, 'right')],
    330,
  );
  check(() => assert.equal(contacts.compression, 0));
  contacts.update(0.085, []);
  check(() => assert.ok(contacts.compression > 9 && contacts.compression < 11));
  contacts.update(0.8, []);
  check(() => assert.ok(contacts.compression < 0.1));
  check(() =>
    assert.ok(
      contacts.snapshot().active.some((c) => c.contact === 'rightFoot'),
    ),
  );
  contacts.update(0.01, [event('footRelease', 2, 'right')]);
  check(() => assert.equal(contacts.snapshot().active.length, 0));
  contacts.signal('hitContact', 2, 'body', true);
  contacts.update(0.01, [event('noop', 2.01)]);
  check(() =>
    assert.ok(contacts.snapshot().active.some((c) => c.contact === 'body')),
  );
  contacts.update(0.2, []);
  check(() => assert.equal(contacts.snapshot().active.length, 0));
  let now = 2;
  const interactions = [];
  const held = new AttachmentManager(
    () => now,
    (e) => interactions.push(e),
  );
  held.attach('ball', 'twoHandGrip');
  for (let i = 0; i < 8; i++) {
    now += 1 / 120;
    held.sampleAnchors(
      {
        twoHandGrip: { x: now * 80, y: now * -40, angle: 0.2 },
        rightHand: { x: 999, y: 999, angle: 0 },
      },
      now,
    );
  }
  const release = held.release();
  check(() =>
    assert.ok(
      Math.abs(release.velocity.x - 80) < 1e-6 &&
        Math.abs(release.velocity.y + 40) < 1e-6,
    ),
  );
  check(() => assert.equal(release.x, now * 80));
  check(() => assert.equal(interactions[0].time, 2));
  check(() => assert.equal(interactions.at(-1).time, now));
  check(() => assert.throws(() => held.transfer('leftHand'), /possession/));
  held.attach('ball');
  held.transfer('leftHand');
  check(() => assert.equal(held.snapshot().anchor, 'leftHand'));
  // Evaluate Phaser's ALREADY bundled Matter primitives without a renderer or a new engine.
  const require = createRequire(import.meta.url),
    Matter = require('../node_modules/phaser/src/physics/matter-js/CustomMain.js');
  const engine = Matter.Engine.create({ gravity: { x: 0, y: 0 } }),
    wall = Matter.Bodies.rectangle(150, 0, 20, 200, { isStatic: true }),
    player = Matter.Bodies.circle(0, 0, 30, { frictionAir: 0 });
  Matter.Composite.add(engine.world, [wall, player]);
  Matter.Body.setVelocity(player, { x: 4, y: 0 });
  for (let i = 0; i < 120; i++) Matter.Engine.update(engine, 1000 / 120);
  check(() =>
    assert.ok(
      player.position.x < 111,
      'Bundled Matter resolves basic character/obstacle collision',
    ),
  );
  Matter.Body.applyForce(player, player.position, { x: -0.02, y: 0 });
  Matter.Engine.update(engine, 1000 / 120);
  check(() =>
    assert.ok(player.velocity.x < 0, 'Bundled Matter supplies impulses'),
  );
  Matter.Engine.clear(engine);
}
