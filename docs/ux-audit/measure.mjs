// Run via Playwright page.evaluate(measure). No text, input values or URLs.
export function measure() {
  const root = document.scrollingElement || document.documentElement;
  const visible = (el) => {
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      return false;
    if (getComputedStyle(el).visibility !== 'visible') return false;
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (node.matches('details:not([open])') && !node.querySelector(':scope > summary')?.contains(el)) {
        return false;
      }
    }
    return [...el.getClientRects()].some((r) => r.width > 0 && r.height > 0);
  };
  const modals = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].filter(visible);
  const scope = modals.findLast((el) => el.contains(document.activeElement)) ?? modals.at(-1) ?? document;
  const selector = 'button,a[href],input,textarea,select,summary,[role="button"],[tabindex="0"]';
  const targets = [...scope.querySelectorAll(selector)]
    .filter((el) => !el.matches(':disabled,[disabled]') && !el.closest('[aria-disabled="true"]') && visible(el))
    .map((el) => {
      const boxes = [...el.getClientRects()];
      const effective = getComputedStyle(el).pointerEvents === 'none' ? [] : [...boxes];
      if (el.matches('input[type="checkbox"],input[type="radio"]')) {
        for (const label of el.labels ?? []) {
          if (scope.contains(label) && visible(label) && getComputedStyle(label).pointerEvents !== 'none') {
            // Keep fragments separate so a gap between the input and label never counts as clickable.
            effective.push(...label.getClientRects());
          }
        }
      }
      return { boxes, effective };
    });
  const below = (key, size) =>
    targets.filter((target) => !target[key].some((r) => r.width >= size && r.height >= size)).length;
  return {
    viewport: innerWidth + 'x' + innerHeight,
    height: root.scrollHeight,
    overflowX: Math.max(0, root.scrollWidth - root.clientWidth),
    targets: targets.length,
    small24: below('boxes', 24),
    small44: below('boxes', 44),
    effectiveSmall24: below('effective', 24),
    effectiveSmall44: below('effective', 44),
    density: document.documentElement.dataset.density ?? 'NA',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    takenAtUtc: new Date().toISOString(),
    method: 'v2.1',
    targetStatus: 'signal',
  };
}

// Compare opaque sRGB samples. Supply actual composited backgrounds behind the glyph.
export function contrastSamples(foreground, backgrounds) {
  function luminance(hex) {
    if (!/^#[a-f0-9]{6}$/i.test(hex)) throw new Error('Expected #RRGGBB');
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)
      .map((pair) => {
        const value = Number.parseInt(pair, 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const fg = luminance(foreground);
  return backgrounds
    .map((background) => {
      const bg = luminance(background);
      return { foreground, background, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
    })
    .sort((a, b) => a.ratio - b.ratio);
}
