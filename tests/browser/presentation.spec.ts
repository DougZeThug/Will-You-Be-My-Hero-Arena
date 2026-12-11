import { test, expect } from 'playwright/test';
import { openScenario, checkpoint } from './helpers';

test('Presentation: recorded HUD follows revealed scores and registered holes', async ({
  page,
}) => {
  await openScenario(page, 'cornhole-performance');
  for (const point of ['release', 'result', 'finish', 'release']) {
    await checkpoint(page, point);
    const s = await page.evaluate(
      () => window.__HERO_ARENA__.getState() as any,
    );
    expect(s.rendering.presentation.players.map((p: any) => p.score)).toEqual(
      s.event.scores,
    );
    expect(
      s.rendering.presentation.players.map((p: any) => p.remaining),
    ).toEqual(
      s.rendering.presentation.players.map(
        (p: any) =>
          p.total -
          s.rendering.event.resolved.filter(
            (a: any) => a.actor === s.rendering.presentation.players.indexOf(p),
          ).length,
      ),
    );
    expect(s.rendering.equipmentRegistration).toHaveLength(2);
    for (const p of s.rendering.equipmentRegistration) {
      expect(
        Math.hypot(p.hole.x - p.expected.x, p.hole.y - p.expected.y),
      ).toBeLessThan(0.001);
    }
  }
});

test('Presentation: the HUD clears the basketball flight path', async ({
  page,
}) => {
  await openScenario(page, 'basketball-recorded');
  await checkpoint(page, 'flight');
  const s = await page.evaluate(() => window.__HERO_ARENA__.getState() as any);
  expect(s.rendering.presentation.protectedPoints.length).toBeGreaterThan(0);
  expect(s.rendering.presentation.visibility.header).toBe(false);
  await checkpoint(page, 'result');
  const result = await page.evaluate(
    () => window.__HERO_ARENA__.getState() as any,
  );
  expect(result.rendering.presentation.visibility.header).toBe(true);
});
