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
  // A label containing the input is one rectangle. Disjoint hit areas need manual review.
  const shapes = targets.map(({ effective }) => {
    const rect = effective.find((r) =>
      effective.every(
        (part) => r.left <= part.left && r.right >= part.right && r.top <= part.top && r.bottom >= part.bottom,
      ),
    );
    const small = !effective.some((r) => r.width >= 24 && r.height >= 24);
    return { rect, small, effective };
  });
  const spacingException = { clear: 0, conflict: 0, review: 0 };
  const distance = (x, y, r) =>
    Math.hypot(Math.max(0, r.left - x, x - r.right), Math.max(0, r.top - y, y - r.bottom));
  for (const shape of shapes) {
    if (!shape.small) continue;
    if (!shape.rect) {
      spacingException.review++;
      continue;
    }
    const x = shape.rect.left + shape.rect.width / 2;
    const y = shape.rect.top + shape.rect.height / 2;
    let status = 'clear';
    for (const other of shapes) {
      if (other === shape) continue;
      const r = other.rect;
      if (!r) {
        if (other.effective.some((part) => distance(x, y, part) <= 24)) status = 'review';
        continue;
      }
      const edgeGap = distance(x, y, r) - 12;
      const gap = other.small
        ? Math.min(edgeGap, Math.hypot(x - r.left - r.width / 2, y - r.top - r.height / 2) - 24)
        : edgeGap;
      if (gap < 0) {
        status = 'conflict';
        break;
      }
      if (gap === 0) status = 'review';
    }
    spacingException[status]++;
  }
  const tightGaps = [];
  const gapContainers = ['.home', '.detail', '.reports', '.workspace-main', '.settings-nav'];
  for (const selector of gapContainers) {
    for (const parent of [...scope.querySelectorAll(selector)].filter(visible)) {
      const children = [...parent.children]
        .filter((el) => !el.matches('.home-tools, .visually-hidden') && visible(el))
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
      for (let index = 0; index + 1 < children.length; index += 1) {
        const first = children[index];
        const second = children[index + 1];
        if (second.rect.top < first.rect.bottom - 0.5) continue;
        const overlap =
          Math.min(first.rect.right, second.rect.right) - Math.max(first.rect.left, second.rect.left);
        if (overlap <= 0) continue;
        const gap = second.rect.top - first.rect.bottom;
        if (gap < 3)
          tightGaps.push({
            container: selector,
            gap: Math.round(gap * 10) / 10,
            first: String(first.el.className || first.el.tagName).slice(0, 40),
            second: String(second.el.className || second.el.tagName).slice(0, 40),
          });
      }
    }
  }
  return {
    spacingException,
    tightGaps,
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
    method: 'v2.2',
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
