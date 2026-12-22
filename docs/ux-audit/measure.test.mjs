import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { contrastSamples, measure } from './measure.mjs';

test('historical chart palette and gradient stops', () => {
  const palette = ['#059669', '#2563eb', '#d97706', '#8b5cf6', '#e11d48', '#0891b2'];
  for (const fg of palette) {
    for (const { ratio } of contrastSamples(fg, ['#FFFFFF', '#162726'])) assert.ok(ratio >= 3);
  }
  for (const [fg, min, max] of [
    ['#C5F8E6', 4.15, 7.1],
    ['#607672', 1, 1.71],
    ['#057C59', 1.07, 1.6],
  ]) {
    const samples = contrastSamples(fg, ['#075947', '#098161']);
    assert.equal(samples[0].background, '#098161');
    assert.deepEqual(
      samples.map(({ ratio }) => Number(ratio.toFixed(2))),
      [min, max],
    );
  }
});

test('exclude unavailable controls and measure associated labels separately', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <button disabled>x</button><fieldset disabled><input></fieldset>
    <div inert><button>x</button></div><div aria-hidden="true"><input></div>
    <input hidden><input style="visibility:hidden"><div aria-disabled="true"><button>x</button></div>
    <details><summary>open</summary><input></details><div aria-modal="true" hidden><input></div>
  `);
  assert.equal((await page.evaluate(measure)).targets, 1);
  await page.setContent(`
    <label style="display:block;width:60px;height:44px"><input type=checkbox></label>
    <input id=x type=radio><label for=x style="display:inline-block;width:36px;height:24px">X</label>
    <input type=checkbox><label hidden for=x>ignore</label>
  `);
  const m = await page.evaluate(measure);
  assert.deepEqual([m.targets, m.small24, m.small44, m.effectiveSmall24, m.effectiveSmall44], [3, 3, 3, 1, 2]);
  await page.setContent('<button>outside</button><dialog open><button>inside</button></dialog>');
  assert.equal((await page.evaluate(measure)).targets, 1);
});

test('probe checkbox hit areas using application styles in isolation', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<main><div class="workspace">
    <div class="history-item"><input type="checkbox" aria-label="Строка"><details><summary>Строка</summary></details></div>
    <fieldset class="tg-events"><label class="tg-check"><input type=checkbox>Просрочка</label></fieldset>
    <fieldset class="goals-accounts"><label class="toggle"><input type=checkbox>Счёт</label></fieldset>
  </div></main>`);
  for (const name of ['history', 'telegram', 'goals', 'theme', 'style', 'workspace']) {
    const base = name === 'theme' ? '../design/' : '../../apps/web/src/';
    await page.addStyleTag({ content: readFileSync(new URL(base + name + '.css', import.meta.url), 'utf8') });
  }
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const selector of ['.history-item', '.tg-check', '.toggle']) {
      const row = page.locator(selector);
      const box = row.locator('input');
      const r = await row.boundingBox();
      const b = await box.boundingBox();
      await page.mouse.click(r.x + r.width - 8, r.y + r.height / 2);
      const toggled = await box.isChecked();
      t.diagnostic(
        JSON.stringify({ width, selector, field: [b.width, b.height], row: [r.width, r.height], toggled }),
      );
      if (selector !== '.history-item') assert.ok(toggled);
      if (toggled) await box.uncheck();
    }
  }
});
