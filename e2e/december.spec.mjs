import { december } from './december.mjs';
import { expect, test } from './fixtures.mjs';

test('December cash gap on desktop and mobile', async ({ page, user }) => {
  expect(user.email).toBeTruthy();
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'));
  await page.goto('/');
  await december(page);
});
