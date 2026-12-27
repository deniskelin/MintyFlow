export async function contrastOf(locator, property = 'color') {
  return locator.evaluate((element, property) => {
    const parse = (value) => {
      const srgb = value.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);
      if (srgb) {
        return {
          r: 255 * Number(srgb[1]),
          g: 255 * Number(srgb[2]),
          b: 255 * Number(srgb[3]),
          a: Number(srgb[4] ?? 1),
        };
      }
      const match = value.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
      if (!match) return null;
      return {
        r: Number(match[1]),
        g: Number(match[2]),
        b: Number(match[3]),
        a: match[4] === undefined ? 1 : Number(match[4]),
      };
    };
    const blend = (foreground, background) => ({
      r: foreground.r * foreground.a + background.r * (1 - foreground.a),
      g: foreground.g * foreground.a + background.g * (1 - foreground.a),
      b: foreground.b * foreground.a + background.b * (1 - foreground.a),
      a: 1,
    });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const normalized = value / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const style = getComputedStyle(element);
    const foreground = parse(style.getPropertyValue(property));
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const background = parse(getComputedStyle(node).backgroundColor);
      if (background && background.a > 0) {
        layers.push(background);
        if (background.a === 1) break;
      }
    }
    let background = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) background = blend(layer, background);
    const finalForeground = blend(foreground, background);
    const left = luminance(finalForeground);
    const right = luminance(background);
    return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
  }, property);
}
