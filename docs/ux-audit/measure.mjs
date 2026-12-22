// Run via Playwright page.evaluate(measure). No text, input values or URLs.
export function measure() {
  const root = document.scrollingElement || document.documentElement;
  const scope = document.querySelector('dialog[open], [aria-modal="true"]') || document;
  const selector = 'button,a[href],input,textarea,select,summary,[role="button"],[tabindex="0"]';
  const boxes = [...scope.querySelectorAll(selector)]
    .filter((el) => {
      const css = getComputedStyle(el);
      return css.visibility !== 'hidden' && css.display !== 'none';
    })
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const below = (size) => boxes.filter((r) => Math.min(r.width, r.height) < size).length;
  return {
    viewport: innerWidth + 'x' + innerHeight,
    height: root.scrollHeight,
    overflowX: Math.max(0, root.scrollWidth - root.clientWidth),
    targets: boxes.length,
    small24: below(24),
    small44: below(44),
  };
}

// Compare opaque sRGB samples. Supply actual composited backgrounds behind the glyph.
export function contrastSamples(foreground, backgrounds) {
  function luminance(hex) {
    if (!/^#[a-f0-9]{6}$/i.test(hex)) throw new Error('Expected #RRGGBB');
    const [r, g, b] = hex.slice(1).match(/../g).map((pair) => {
      const value = Number.parseInt(pair, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const fg = luminance(foreground);
  return backgrounds.map((background) => {
    const bg = luminance(background);
    return { foreground, background, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
  }).sort((a, b) => a.ratio - b.ratio);
}
