import assert from 'node:assert/strict';
export async function testPerformanceTimeline({ check }) {
  const { GestureMemory, performancePersonalities } =
    await import('../.test-build/engine/characters/PerformancePersonality.mjs');
  const a = new GestureMemory(18),
    b = new GestureMemory(18),
    choices = [];
  for (let i = 0; i < 100; i++) {
    const pool = { chestTap: 1, fistPump: 1, subtleNod: 1 };
    const x = a.choose(pool, () => true);
    choices.push(x);
    check(() =>
      assert.equal(
        x,
        b.choose(pool, () => true),
      ),
    );
  }
  check(() =>
    assert.ok(
      choices.filter((v, i) => v === choices[i - 1]).length < 25,
      'Recent choices suppress obvious repetition',
    ),
  );
  check(() => assert.ok(a.recent.length <= 4));
  check(() =>
    assert.equal(
      a.choose({ bagFlip: 1 }, () => false),
      'none',
    ),
  );
  check(() =>
    assert.notDeepEqual(
      performancePersonalities.doug,
      performancePersonalities.dan,
    ),
  );
}
