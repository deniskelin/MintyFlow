import {
  hexToRgb,
  hslToRgb,
  normalizeHex,
  normalizeHexInput,
  rgbToHex,
  rgbToHsl,
  roundedHue,
  type Hsl,
  type Rgb,
} from './color-utils';

export type PanelKey = 'h' | 's' | 'l' | 'r' | 'g' | 'b' | 'hex';
export type NumericPanelKey = Exclude<PanelKey, 'hex'>;
export type PanelError = 'number' | 'range' | 'hex';

export type ColorDraft = {
  rgb: Rgb;
  hsl: Hsl;
  hex: string;
};

export type PanelState = {
  draft: ColorDraft;
  fields: Record<PanelKey, string>;
  errors: Partial<Record<PanelKey, PanelError>>;
};

export const panelStepRanges: Readonly<Record<NumericPanelKey, { min: number; max: number }>> = {
  h: { min: 0, max: 359 },
  s: { min: 0, max: 100 },
  l: { min: 0, max: 100 },
  r: { min: 0, max: 255 },
  g: { min: 0, max: 255 },
  b: { min: 0, max: 255 },
};

const ranges: Record<NumericPanelKey, { min: number; max: number }> = {
  ...panelStepRanges,
  h: { min: 0, max: 360 },
};

function draftFromRgb(rgb: Rgb): ColorDraft {
  const rounded = { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b) };
  return { rgb: rounded, hsl: rgbToHsl(rounded), hex: rgbToHex(rounded) };
}

function draftFromHsl(hsl: Hsl): ColorDraft {
  const rgb = hslToRgb(hsl);
  return { rgb, hsl, hex: rgbToHex(rgb) };
}

export function draftFromHex(hex: string): ColorDraft {
  const normalized = normalizeHex(hex) ?? '#000000';
  return draftFromRgb(hexToRgb(normalized));
}

export function panelFields(draft: ColorDraft): Record<PanelKey, string> {
  return {
    h: String(roundedHue(draft.hsl.h)),
    s: String(Math.round(draft.hsl.s)),
    l: String(Math.round(draft.hsl.l)),
    r: String(draft.rgb.r),
    g: String(draft.rgb.g),
    b: String(draft.rgb.b),
    hex: draft.hex,
  };
}

export function panelFromHex(hex: string): PanelState {
  const draft = draftFromHex(hex);
  return { draft, fields: panelFields(draft), errors: {} };
}

export function panelHasErrors(state: PanelState): boolean {
  return Object.keys(state.errors).length > 0;
}

function synced(state: PanelState, draft: ColorDraft, keep?: { key: PanelKey; raw: string }): PanelState {
  const fields = panelFields(draft);
  if (keep) fields[keep.key] = keep.raw;
  return { draft, fields, errors: {} };
}

export function panelSetHsl(state: PanelState, patch: Partial<Hsl>): PanelState {
  const hsl = {
    h: patch.h ?? state.draft.hsl.h,
    s: patch.s ?? state.draft.hsl.s,
    l: patch.l ?? state.draft.hsl.l,
  };
  return synced(state, draftFromHsl(hsl));
}

export function panelSetHue(state: PanelState, hue: number): PanelState {
  return panelSetHsl(state, { h: hue });
}

export function panelSetSaturationLightness(state: PanelState, saturation: number, lightness: number): PanelState {
  return panelSetHsl(state, { s: saturation, l: lightness });
}

function isRgbKey(key: PanelKey): key is 'r' | 'g' | 'b' {
  return key === 'r' || key === 'g' || key === 'b';
}

export function panelEdit(state: PanelState, key: PanelKey, raw: string): PanelState {
  if (key === 'hex') {
    const normalized = normalizeHexInput(raw);
    if (!normalized) {
      return {
        ...state,
        fields: { ...state.fields, hex: raw },
        errors: { ...state.errors, hex: 'hex' },
      };
    }
    const draft = draftFromHex(normalized);
    return synced(state, draft, { key: 'hex', raw });
  }
  const trimmed = raw.trim();
  const value = /^[+-]?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isInteger(value)) {
    return {
      ...state,
      fields: { ...state.fields, [key]: raw },
      errors: { ...state.errors, [key]: 'number' },
    };
  }
  const range = ranges[key];
  if (value < range.min || value > range.max) {
    return {
      ...state,
      fields: { ...state.fields, [key]: raw },
      errors: { ...state.errors, [key]: 'range' },
    };
  }
  let draft: ColorDraft;
  if (key === 'h') draft = draftFromHsl({ ...state.draft.hsl, h: value });
  else if (key === 's') draft = draftFromHsl({ ...state.draft.hsl, s: value });
  else if (key === 'l') draft = draftFromHsl({ ...state.draft.hsl, l: value });
  else if (isRgbKey(key)) draft = draftFromRgb({ ...state.draft.rgb, [key]: value });
  else draft = state.draft;
  return synced(state, draft, { key, raw });
}

export function panelStep(state: PanelState, key: NumericPanelKey, delta: number): PanelState {
  const range = panelStepRanges[key];
  const current = Number(panelFields(state.draft)[key]);
  const next = Math.min(range.max, Math.max(range.min, Math.round(current + delta)));
  if (next === current) return state;
  return panelEdit(state, key, String(next));
}

export function panelCommit(state: PanelState, key: PanelKey): PanelState {
  if (state.errors[key]) return state;
  if (key === 'h' && state.draft.hsl.h === 360) {
    const draft = draftFromHsl({ ...state.draft.hsl, h: 0 });
    return { ...state, draft, fields: { ...state.fields, h: '0' } };
  }
  const canonical = panelFields(state.draft)[key];
  if (state.fields[key] === canonical) return state;
  return { ...state, fields: { ...state.fields, [key]: canonical } };
}

export function panelHex(state: PanelState): string {
  return state.draft.hex;
}
