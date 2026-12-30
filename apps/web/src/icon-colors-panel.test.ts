import { describe, expect, test } from 'vitest';
import {
  panelCommit,
  panelEdit,
  panelFields,
  panelFromHex,
  panelHasErrors,
  panelSetHue,
  panelSetSaturationLightness,
  panelStep,
} from './color-panel';
import { rgbToHsl, rgbToHex } from './color-utils';

describe('panel custom color draft', () => {
  test('initializes fields from canonical hex', () => {
    const panel = panelFromHex('#A94DC1');
    expect(panel.draft.hex).toBe('#a94dc1');
    expect(panel.fields).toEqual({
      h: '288',
      s: '48',
      l: '53',
      r: '169',
      g: '77',
      b: '193',
      hex: '#a94dc1',
    });
    expect(panel.errors).toEqual({});
    expect(panelHasErrors(panel)).toBe(false);
  });

  test('keeps exact H/S/L while changing only the edited component', () => {
    const start = panelFromHex('#ff0001');
    const exactHue = start.draft.hsl.h;
    expect(start.fields.h).toBe('0');
    expect(exactHue).toBeGreaterThan(359);
    expect(exactHue).toBeLessThan(360);
    const lighter = panelEdit(start, 's', '50');
    expect(lighter.draft.hsl.h).toBe(exactHue);
    expect(lighter.draft.hsl.l).toBe(start.draft.hsl.l);
    expect(lighter.draft.hsl.s).toBe(50);
    expect(panelEdit(lighter, 's', '100').draft.hex).toBe('#ff0001');
    expect(lighter.fields.h).toBe('0');
    const lightness = panelEdit(start, 'l', '40');
    expect(lightness.draft.hsl.h).toBe(exactHue);
    expect(lightness.draft.hsl.s).toBe(start.draft.hsl.s);
    expect(lightness.draft.hsl.l).toBe(40);
  });

  test('slider and 2D field preserve stored H and other exact component', () => {
    const start = panelFromHex('#ff0001');
    const exactHue = start.draft.hsl.h;
    const saturated = panelSetSaturationLightness(start, 30, 60);
    expect(saturated.draft.hsl.h).toBe(exactHue);
    expect(saturated.draft.hsl.s).toBe(30);
    expect(saturated.draft.hsl.l).toBe(60);
    expect(saturated.fields.s).toBe('30');
    const hue = panelSetHue(start, 200);
    expect(hue.draft.hsl).toEqual({ h: 200, s: start.draft.hsl.s, l: start.draft.hsl.l });
    expect(hue.fields.h).toBe('200');
  });

  test('preserves hue at S=0 and hue/saturation at L=0 and L=100', () => {
    const colored = panelSetHue(panelFromHex('#ff0000'), 120);
    const gray = panelEdit(colored, 's', '0');
    expect(gray.draft.hsl).toEqual({ h: 120, s: 0, l: 50 });
    expect(gray.draft.hex).toBe('#808080');
    const recolored = panelEdit(gray, 's', '100');
    expect(recolored.draft.hex).toBe('#00ff00');
    const black = panelEdit(colored, 'l', '0');
    expect(black.draft.hsl).toEqual({ h: 120, s: 100, l: 0 });
    expect(black.draft.hex).toBe('#000000');
    const white = panelEdit(black, 'l', '100');
    expect(white.draft.hsl).toEqual({ h: 120, s: 100, l: 100 });
    expect(white.draft.hex).toBe('#ffffff');
    const restored = panelEdit(white, 'l', '50');
    expect(restored.draft.hex).toBe('#00ff00');
  });

  test('RGB and HEX input recompute exact HSL from the 8-bit channels', () => {
    const colored = panelSetHue(panelFromHex('#ff0000'), 120);
    const grayHex = panelEdit(colored, 'hex', '#808080');
    expect(grayHex.draft.hsl.h).toBe(0);
    expect(grayHex.draft.hsl.s).toBe(0);
    expect(grayHex.draft.hsl.l).toBeCloseTo(50.196, 3);
    expect(grayHex.fields).toMatchObject({ h: '0', s: '0', l: '50', r: '128', g: '128', b: '128' });
    const fromRgb = panelEdit(grayHex, 'r', '255');
    expect(fromRgb.draft.rgb).toEqual({ r: 255, g: 128, b: 128 });
    expect(fromRgb.draft.hsl).toEqual(rgbToHsl({ r: 255, g: 128, b: 128 }));
    expect(fromRgb.draft.hex).toBe(rgbToHex({ r: 255, g: 128, b: 128 }));
  });

  test('accepts H=360 and normalizes it to 0 on commit', () => {
    const panel = panelEdit(panelFromHex('#ff0000'), 'h', '360');
    expect(panel.errors).toEqual({});
    expect(panel.fields.h).toBe('360');
    expect(panel.draft.hsl.h).toBe(360);
    const committed = panelCommit(panel, 'h');
    expect(committed.draft.hsl.h).toBe(0);
    expect(committed.fields.h).toBe('0');
    expect(committed.draft.hex).toBe(panel.draft.hex);
  });

  test('rejects out of range and non-numeric values without changing the draft', () => {
    const start = panelFromHex('#a94dc1');
    const invalidCases: [Parameters<typeof panelEdit>[1], string, string][] = [
      ['h', '-1', 'range'],
      ['h', '361', 'range'],
      ['s', '101', 'range'],
      ['s', '-1', 'range'],
      ['l', '101', 'range'],
      ['l', 'abc', 'number'],
      ['r', '256', 'range'],
      ['r', '-1', 'range'],
      ['g', '1.5', 'number'],
      ['b', '', 'number'],
      ['hex', '#abc', 'hex'],
      ['hex', '#gggggg', 'hex'],
      ['hex', '', 'hex'],
    ];
    for (const [key, raw, error] of invalidCases) {
      const next = panelEdit(start, key, raw);
      expect(next.draft).toEqual(start.draft);
      expect(next.fields[key]).toBe(raw);
      expect(next.errors[key]).toBe(error);
      expect(panelHasErrors(next)).toBe(true);
    }
  });

  test('valid control change resynchronizes fields and clears errors', () => {
    const start = panelFromHex('#a94dc1');
    const broken = panelEdit(start, 'r', '999');
    expect(panelHasErrors(broken)).toBe(true);
    const recovered = panelEdit(broken, 's', '50');
    expect(recovered.errors).toEqual({});
    expect(recovered.fields.r).toBe(String(recovered.draft.rgb.r));
    expect(recovered.fields.hex).toBe(recovered.draft.hex);
    const fromArea = panelSetHue(broken, 10);
    expect(fromArea.errors).toEqual({});
    expect(fromArea.fields.hex).toBe(fromArea.draft.hex);
  });

  test('HEX input accepts #, no #, spaces, uppercase and normalizes on commit', () => {
    for (const raw of ['#A94DC1', 'A94DC1', '  #a94dc1  ', ' a94Dc1 ']) {
      const edited = panelEdit(panelFromHex('#000000'), 'hex', raw);
      expect(edited.errors).toEqual({});
      expect(edited.draft.hex).toBe('#a94dc1');
      expect(edited.fields.r).toBe('169');
      const committed = panelCommit(edited, 'hex');
      expect(committed.fields.hex).toBe('#a94dc1');
      expect(committed.errors).toEqual({});
    }
  });

  test('committing untouched fields does not rewrite the canonical hex', () => {
    const start = panelFromHex('#a94dc1');
    let state = start;
    for (const key of ['h', 's', 'l', 'r', 'g', 'b', 'hex'] as const) {
      state = panelCommit(state, key);
      expect(state.draft).toEqual(start.draft);
      expect(state.fields).toEqual(start.fields);
    }
  });

  test('committing an erroneous field keeps the error and raw value', () => {
    const broken = panelEdit(panelFromHex('#a94dc1'), 'hex', 'a94');
    const committed = panelCommit(broken, 'hex');
    expect(committed.errors.hex).toBe('hex');
    expect(committed.fields.hex).toBe('a94');
    expect(panelHasErrors(committed)).toBe(true);
  });

  test('panelFields display rounded values modulo 360', () => {
    const panel = panelFromHex('#ff0001');
    const fields = panelFields(panel.draft);
    expect(fields.h).toBe('0');
    expect(fields.hex).toBe('#ff0001');
  });

  test('panelStep adjusts numeric fields, clamps boundaries and preserves exact hue', () => {
    const start = panelFromHex('#ff0001');
    const exactHue = start.draft.hsl.h;
    const lighter = panelFromHex('#a94dc1');
    const brighter = panelStep(lighter, 's', 1);
    expect(brighter.draft.hsl.h).toBe(lighter.draft.hsl.h);
    expect(brighter.fields.s).toBe('49');
    expect(panelStep(brighter, 's', -1).fields.s).toBe('48');
    expect(panelStep(start, 's', 1).fields.s).toBe('100');
    expect(panelStep(panelFromHex('#ff0000'), 'r', -1).fields.r).toBe('254');
    expect(panelStep(panelFromHex('#000000'), 'r', -1).fields.r).toBe('0');
    expect(panelStep(panelFromHex('#ff0000'), 'r', 1).fields.r).toBe('255');
    const maxHue = panelSetHue(start, 359);
    expect(panelStep(maxHue, 'h', 1).fields.h).toBe('359');
    const maxWhite = panelStep(panelFromHex('#ffffff'), 'l', 1);
    expect(maxWhite.fields.l).toBe('100');
    const broken = panelEdit(lighter, 'g', '999');
    const recovered = panelStep(broken, 'g', 1);
    expect(recovered.errors).toEqual({});
    expect(recovered.fields.g).toBe('78');
    const preservedExactHue = panelStep(start, 's', 0);
    expect(preservedExactHue).toBe(start);
    expect(start.draft.hsl.h).toBe(exactHue);
  });
});
