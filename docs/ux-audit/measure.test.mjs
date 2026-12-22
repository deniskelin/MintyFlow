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
    <input style="opacity:0"><div style="opacity:0"><button>transparent ancestor</button></div>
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
      assert.equal(toggled, selector !== '.history-item', `${selector} at ${width}px`);
      if (toggled) await box.uncheck();
    }
  }
});

test('wrapped label, padding and gap activate only the intended control', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <style>
      body { display: grid; gap: 12px; font: 16px/22px sans-serif; }
      label { display: flex; padding: 12px; gap: 8px; align-items: center; }
      input { flex: none; width: 16px; height: 16px; margin: 0; }
    </style>
    <label><input type="checkbox"><div><span>Напоминать о предстоящих операциях и сроках внесения платежей по всем выбранным счетам</span></div></label>
    <label><input type="checkbox">Следующее действие</label>
  `);
  const inputs = page.locator('input');
  const states = () => inputs.evaluateAll((items) => items.map((item) => item.checked));
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const first = await page.locator('label').first().boundingBox();
    const next = await page.locator('label').last().boundingBox();
    const lines = await page
      .locator('span')
      .evaluate((el) => [...el.getClientRects()].map((r) => [r.x + r.width / 2, r.y + r.height / 2]));
    assert.ok(lines.length > 1);
    const { small44, effectiveSmall44 } = await page.evaluate(measure);
    assert.deepEqual([small44, effectiveSmall44], [2, 0]);
    for (const [x, y] of [
      lines[0],
      lines.at(-1),
      [first.x + 4, first.y + 4],
      [first.x + first.width - 4, first.y + first.height - 4],
    ]) {
      await page.mouse.click(x, y);
      assert.deepEqual(await states(), [true, false]);
      await inputs.first().uncheck();
    }
    await page.mouse.click(first.x + 8, (first.y + first.height + next.y) / 2);
    assert.deepEqual(await states(), [false, false]);
    await page.mouse.click(next.x + 4, next.y + 4);
    assert.deepEqual(await states(), [false, true]);
    await inputs.last().uncheck();
  }
});

test('spacing probes distinguish nearby small targets and full-size neighbours', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  for (const [size, gap, expected] of [
    [20, 3, 'conflict'],
    [20, 4, 'review'],
    [20, 5, 'clear'],
    [44, 1, 'conflict'],
    [44, 2, 'review'],
    [44, 3, 'clear'],
  ]) {
    await page.setContent(`
      <style>
        body { display:flex; align-items:center; gap:${gap}px; }
        button { padding:0; border:0; width:20px; height:20px; }
        button + button { width:${size}px; height:${size}px; }
      </style>
      <button>A</button><button>B</button>
    `);
    const m = await page.evaluate(measure);
    assert.equal(m.effectiveSmall24, size === 20 ? 2 : 1);
    assert.deepEqual(m.spacingException, { clear: 0, conflict: 0, review: 0, [expected]: m.effectiveSmall24 });
  }
  await page.setContent(`
    <style>button {position:absolute;width:12px;height:12px;padding:0;border:0}</style>
    <button style="top:0;left:0">A</button><button style="top:17px;left:17px">B</button>
  `);
  assert.equal((await page.evaluate(measure)).spacingException.clear, 2);
  await page
    .locator('button')
    .last()
    .evaluate((el) => {
      el.style.top = '16px';
    });
  assert.equal((await page.evaluate(measure)).spacingException.conflict, 2);
  // The centres are over 24px apart, but each circle intersects the other button's corner.
  await page.addStyleTag({ content: 'button { width:20px; height:20px } button + button { top:17px !important }' });
  assert.equal((await page.evaluate(measure)).spacingException.conflict, 2);
  await page.setContent('<input id=x type=checkbox><label for=x style="margin-left:40px">X</label>');
  assert.equal((await page.evaluate(measure)).spacingException.review, 1);
});
