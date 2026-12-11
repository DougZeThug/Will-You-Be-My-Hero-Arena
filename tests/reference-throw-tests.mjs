import assert from 'node:assert/strict';
export async function testReferenceThrow({ check }) {
  const { AttachmentManager } =
    await import('../.test-build/engine/equipment/AttachmentManager.mjs');
  const { sampleRoot } =
    await import('../.test-build/lab/human-motion/motion/RootCurve.mjs');
  for (const dt of [1 / 60, 1 / 120, 1 / 144]) {
    const a = new AttachmentManager();
    a.attach('bag');
    for (let i = 0; i < 9; i++) {
      const t = i * dt;
      a.sample({
        time: t,
        x: 300 * t - 1200 * t * t,
        y: -400 * t + 700 * t * t,
        angle: t,
      });
    }
    const r = a.release(),
      t = 8 * dt;
    check(() =>
      assert.ok(
        Math.abs(r.velocity.x - (300 - 2400 * t)) < 1e-6,
        'Release derivative belongs to the newest frame, not middle of history',
      ),
    );
    check(() => assert.ok(Math.abs(r.velocity.y - (-400 + 1400 * t)) < 1e-6));
  }
  const points = [
    { at: 0, x: 0, y: 0 },
    { at: 1, x: 4, y: 0 },
    { at: 2, x: 9, y: 0 },
    { at: 3, x: 0, y: 0 },
  ];
  const e = 1e-5,
    left = (sampleRoot(points, 1).x - sampleRoot(points, 1 - e).x) / e,
    right = (sampleRoot(points, 1 + e).x - sampleRoot(points, 1).x) / e;
  check(() =>
    assert.ok(
      left > 1 && Math.abs(left - right) < 0.001,
      'Root does not stop at a monotone breakdown',
    ),
  );
  for (let t = 0; t < 3; t += 0.01)
    check(() =>
      assert.ok(sampleRoot(points, t).x >= 0 && sampleRoot(points, t).x <= 9),
    );
}
