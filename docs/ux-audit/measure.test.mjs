import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { contrastSamples, measure } from './measure.mjs';

// Порядок совпадает с собранным CSS приложения: стили экранов идут раньше общих из main.tsx.
const applicationStyles = ['telegram', 'history', 'goals', 'theme', 'style', 'auth', 'workspace'];

async function loadApplicationStyles(page) {
  for (const name of applicationStyles) {
    const base = name === 'theme' ? '../design/' : '../../apps/web/src/';
    await page.addStyleTag({ content: readFileSync(new URL(base + name + '.css', import.meta.url), 'utf8') });
  }
}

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

test('theme keeps legacy names and adds verified semantic tokens', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const css = readFileSync(new URL('../design/theme.css', import.meta.url), 'utf8');
  await page.setContent(`<style>${css}</style><div></div>`);
  const names = [
    '--background',
    '--surface',
    '--border',
    '--text',
    '--text-muted',
    '--accent',
    '--accent-soft',
    '--danger',
    '--danger-soft',
    '--info',
    '--info-soft',
    '--brand',
    '--focus',
    '--action',
    '--action-hover',
    '--action-text',
    '--balance-background',
    '--balance-label',
    '--bg',
    '--surface-2',
    '--border-strong',
    '--danger-solid',
    '--success',
    '--success-soft',
    '--warning',
    '--warning-soft',
    '--savings',
    '--savings-soft',
    '--on-balance',
    '--on-balance-muted',
    '--chart-1',
    '--chart-2',
    '--chart-3',
    '--chart-4',
    '--chart-5',
    '--chart-6',
  ];
  const read = () =>
    page.evaluate((keys) => {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries(keys.map((key) => [key, style.getPropertyValue(key).trim()]));
    }, names);
  const light = await read();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  const dark = await read();
  for (const theme of [light, dark]) {
    for (const name of names) assert.ok(theme[name], name);
    for (const token of ['--danger-solid']) {
      assert.ok(contrastSamples(theme[token], ['#FFFFFF'])[0].ratio >= 4.5, token);
    }
    for (const token of ['--on-balance-muted', '--balance-label']) {
      for (const { ratio } of contrastSamples(theme[token], ['#075947', '#098161'])) {
        assert.ok(ratio >= 4.5, `${token} ${ratio}`);
      }
    }
    for (const token of ['--warning', '--success', '--savings']) {
      for (const background of [theme['--surface'], theme[`${token}-soft`]]) {
        assert.ok(contrastSamples(theme[token], [background])[0].ratio >= 4.5, `${token} on ${background}`);
      }
    }
    for (let index = 1; index <= 6; index += 1) {
      assert.ok(contrastSamples(theme[`--chart-${index}`], [theme['--surface']])[0].ratio >= 3, `chart-${index}`);
    }
  }
  assert.ok(contrastSamples(light['--focus'], [light['--surface']])[0].ratio >= 3);
  assert.ok(contrastSamples(dark['--focus'], [dark['--surface']])[0].ratio >= 3);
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
  await page.setContent(`<main><div class="panel"><div class="workspace">
    <div class="history-item"><input type="checkbox" aria-label="Строка"><details><summary>Строка</summary></details></div>
    <fieldset class="tg-events"><label class="tg-check"><input type=checkbox>Просрочка</label></fieldset>
    <fieldset class="goals-accounts"><label class="toggle"><input type=checkbox>Счёт</label></fieldset>
  </div></div></main>`);
  await loadApplicationStyles(page);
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

test('history, Telegram and goal fixture keeps short and long label geometry', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<main><div class="panel"><div class="workspace">
    <section class="tg-events" data-fixture="telegram">
      <legend>События Telegram</legend>
      <label class="tg-check" data-case="telegram-short">
        <input type="checkbox" data-box="telegram-short" aria-label="Короткая подпись Telegram">Просрочка
      </label>
      <label class="tg-check" data-case="telegram-long">
        <input type="checkbox" data-box="telegram-long" aria-label="Длинная подпись Telegram">Уведомлять о просроченных платежах, кассовых разрывах и ближайших списаниях по всем семейным портфелям
      </label>
    </section>
    <fieldset class="goals-accounts" data-fixture="goals">
      <legend>Счета накоплений</legend>
      <label class="toggle" data-case="goal-short">
        <input type="checkbox" data-box="goal-short">Счёт
      </label>
      <label class="toggle" data-case="goal-long">
        <input type="checkbox" data-box="goal-long">Накопительный счёт для длительной семейной поездки и крупных расходов следующего года
      </label>
      <label class="toggle" data-case="goal-other">
        <input type="checkbox" data-box="goal-other">Резервный счёт
      </label>
    </fieldset>
    <div class="history-item" data-case="history-short">
      <input type="checkbox" data-box="history-short" aria-label="Короткая строка истории">
      <details><summary>Короткая строка<small>12.12.2026 · Выполнено</small></summary></details>
    </div>
    <div class="history-item" data-case="history-long">
      <input type="checkbox" data-box="history-long" aria-label="Длинная строка истории">
      <details><summary>Очень длинное название операции для проверки переноса подписи и области нажатия<small>12.12.2026 · Запланировано</small></summary></details>
    </div>
  </div></div></main>`);
  await loadApplicationStyles(page);
  const boxes = page.locator('input[type="checkbox"]');
  const states = () => boxes.evaluateAll((items) => Object.fromEntries(items.map((item) => [item.dataset.box, item.checked])));
  const clickPoint = async (x, y, expected) => {
    await page.mouse.click(x, y);
    assert.deepEqual(await states(), expected);
    await boxes.evaluateAll((items) => {
      for (const item of items) item.checked = false;
    });
  };
  const lines = (selector) =>
    page.locator(selector).evaluate((label) => {
      const range = document.createRange();
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      const rects = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        rects.push(...range.getClientRects());
      }
      return [...new Set(rects)]
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }));
    });

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const unchanged = {
      'telegram-short': false,
      'telegram-long': false,
      'goal-short': false,
      'goal-long': false,
      'goal-other': false,
      'history-short': false,
      'history-long': false,
    };
    for (const box of [
      ['history-short', 24, 24, 24, 24],
      ['history-long', 24, 24, 24, 24],
      ['telegram-short', 24, 24, 20, 20],
      ['telegram-long', 24, 24, 20, 20],
      ['goal-short', 20, 20, 20, 20],
      ['goal-long', 20, 20, 20, 20],
      ['goal-other', 20, 20, 20, 20],
    ]) {
      const [name, narrowWidth, narrowHeight, wideWidth, wideHeight] = box;
      const [expectedWidth, expectedHeight] = width <= 720 ? [narrowWidth, narrowHeight] : [wideWidth, wideHeight];
      const rect = await page.locator(`[data-box="${name}"]`).evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { width: box.width, height: box.height };
      });
      assert.deepEqual([Math.round(rect.width), Math.round(rect.height)], [expectedWidth, expectedHeight], name);
      if (name.startsWith('history-')) {
        const row = page.locator(`[data-case="${name}"]`);
        const rowRect = await row.boundingBox();
        await clickPoint(rowRect.x + rowRect.width - 8, rowRect.y + rowRect.height / 2, unchanged);
        await clickPoint(rowRect.x + rowRect.width / 2, rowRect.y + 4, unchanged);
        await page.locator(`[data-box="${name}"]`).click();
        assert.equal(await page.locator(`[data-box="${name}"]`).isChecked(), true, name);
        await page.locator(`[data-box="${name}"]`).uncheck();
        continue;
      }
      const selector = `[data-case="${name}"]`;
      const labelRect = await page.locator(selector).boundingBox();
      const textLines = await lines(selector);
      if (name === 'telegram-long' || name === 'goal-long') {
        if (width <= 390) assert.ok(textLines.length > 1, `${name} переносится на ${width}px`);
      } else {
        assert.equal(textLines.length, 1, `${name} на ${width}px`);
      }
      const expected = { ...unchanged, [name]: true };
      for (const line of [textLines[0], textLines.at(-1)]) {
        await clickPoint(line.x + line.width / 2, line.y + line.height / 2, expected);
      }
      // Внутренняя область label (включая пустое место справа) переключает только связанное поле.
      await clickPoint(labelRect.x + labelRect.width - 4, labelRect.y + labelRect.height / 2, expected);
    }

    // Внутренние отступы fieldset и промежуток между соседними целями не переключают поля.
    for (const selector of ['[data-fixture="telegram"]', '[data-fixture="goals"]']) {
      const rect = await page.locator(selector).boundingBox();
      await clickPoint(rect.x + rect.width - 4, rect.y + rect.height - 4, unchanged);
    }
    const firstGoal = await page.locator('[data-case="goal-short"]').boundingBox();
    const secondGoal = await page.locator('[data-case="goal-long"]').boundingBox();
    const goalGap = secondGoal.y - (firstGoal.y + firstGoal.height);
    assert.ok(Math.abs(goalGap - 6) < 0.5, `промежуток между целями ${goalGap}px на ${width}px`);
    await clickPoint(firstGoal.x + firstGoal.width / 2, firstGoal.y + firstGoal.height + goalGap / 2, unchanged);

    const geometry = await page.evaluate(measure);
    assert.equal(
      geometry.spacingException.clear + geometry.spacingException.conflict + geometry.spacingException.review,
      geometry.effectiveSmall24,
    );
    const targets = await page.evaluate(() => {
      const toRect = (element) => {
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      };
      const effective = (input) => [toRect(input), ...(input.labels ? [...input.labels].map(toRect) : [])];
      const all = [...document.querySelectorAll('input[type="checkbox"], details > summary')];
      return [...document.querySelectorAll('input[type="checkbox"]')].map((input) => {
        const field = toRect(input);
        const label = input.closest('label');
        const own = effective(input);
        const small = !own.some((rect) => rect.width >= 24 && rect.height >= 24);
        let nearest = Infinity;
        for (const other of all) {
          if (other === input) continue;
          const others = other.matches('input[type="checkbox"]') ? effective(other) : [toRect(other)];
          for (const left of own) {
            for (const right of others) {
              const dx = Math.max(0, left.left - right.right, right.left - left.right);
              const dy = Math.max(0, left.top - right.bottom, right.top - left.bottom);
              nearest = Math.min(nearest, Math.hypot(dx, dy));
            }
          }
        }
        return {
          box: input.dataset.box,
          field: [Math.round(field.width), Math.round(field.height)],
          label: label ? [Math.round(toRect(label).width), Math.round(toRect(label).height)] : null,
          small,
          nearest: Number.isFinite(nearest) ? Math.round(nearest * 10) / 10 : null,
        };
      });
    });
    const padding = await page.evaluate(() =>
      Object.fromEntries(
        ['[data-fixture="telegram"]', '[data-fixture="goals"]', '.tg-check', '.toggle'].map((selector) => {
          const style = getComputedStyle(document.querySelector(selector));
          return [selector, { padding: style.padding, gap: style.gap, margin: style.margin }];
        }),
      ),
    );
    t.diagnostic(
      JSON.stringify({
        width,
        lines: {
          telegramShort: (await lines('[data-case="telegram-short"]')).length,
          telegramLong: (await lines('[data-case="telegram-long"]')).length,
          goalShort: (await lines('[data-case="goal-short"]')).length,
          goalLong: (await lines('[data-case="goal-long"]')).length,
        },
        targets,
        spacingException: geometry.spacingException,
        effectiveSmall24: geometry.effectiveSmall24,
        effectiveSmall44: geometry.effectiveSmall44,
        padding,
      }),
    );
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

test('flags tight vertical gaps between stacked blocks', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`
    <style>
      .home-tools, .home-quick, .home-grid, .workspace-main > div { height: 20px; }
      .home-quick { margin-bottom: 8px; }
      .workspace-main > div { margin-bottom: 4px; }
    </style>
    <div class="home">
      <div class="home-tools">Инструменты</div>
      <div class="home-quick">Действия</div>
      <div class="home-grid">Карточки</div>
    </div>
    <div class="workspace-main"><div class="line"></div><div class="cal-controls"></div></div>
  `);
  assert.deepEqual((await page.evaluate(measure)).tightGaps, []);
  await page.addStyleTag({ content: '.home-quick { margin-bottom: 0; }' });
  const tight = await page.evaluate(measure);
  assert.equal(tight.tightGaps.length, 1);
  assert.deepEqual(tight.tightGaps[0], {
    container: '.home',
    gap: 0,
    first: 'home-quick',
    second: 'home-grid',
  });
  await page.addStyleTag({ content: '.home-quick { margin-bottom: 3px; }' });
  assert.deepEqual((await page.evaluate(measure)).tightGaps, []);
});
