import { z } from 'zod';

export type IconColorDefinition = {
  id: string;
  light: string;
  dark: string;
};

export type IconPaletteDefinition = {
  id: string;
  colors: readonly IconColorDefinition[];
};

export const iconPalettes: readonly IconPaletteDefinition[] = [
  {
    id: 'popular',
    colors: [
      { id: 'red', light: '#B91C1C', dark: '#F87171' },
      { id: 'coral', light: '#C2413B', dark: '#FB8B80' },
      { id: 'orange', light: '#C2410C', dark: '#FB923C' },
      { id: 'amber', light: '#B45309', dark: '#FBBF24' },
      { id: 'yellow', light: '#A16207', dark: '#FACC15' },
      { id: 'lime', light: '#4D7C0F', dark: '#A3E635' },
      { id: 'green', light: '#15803D', dark: '#4ADE80' },
      { id: 'emerald', light: '#047857', dark: '#34D399' },
      { id: 'teal', light: '#0F766E', dark: '#2DD4BF' },
      { id: 'sky', light: '#0369A1', dark: '#38BDF8' },
      { id: 'blue', light: '#2563EB', dark: '#60A5FA' },
      { id: 'indigo', light: '#4338CA', dark: '#818CF8' },
      { id: 'violet', light: '#7C3AED', dark: '#A78BFA' },
      { id: 'pink', light: '#BE185D', dark: '#F472B6' },
      { id: 'slate', light: '#475569', dark: '#94A3B8' },
    ],
  },
];

export function iconPalette(paletteId: string): IconPaletteDefinition | undefined {
  return iconPalettes.find((palette) => palette.id === paletteId);
}

export function iconPaletteColor(paletteId: string, colorId: string): IconColorDefinition | undefined {
  return iconPalette(paletteId)?.colors.find((color) => color.id === colorId);
}

export function iconColorVariableName(paletteId: string, colorId: string) {
  return `--icon-color-${paletteId}-${colorId}`;
}

const iconIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const paletteReferencePattern = /^palette:([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const hexColorPattern = /^#[0-9a-fA-F]{6}$/;

export const iconPaletteIdSchema = z.string().max(40).regex(iconIdPattern);
export const iconColorIdSchema = z.string().max(40).regex(iconIdPattern);

export const hexColorInputSchema = z
  .string()
  .regex(hexColorPattern)
  .transform((value) => value.toLowerCase());

export const accountTypeColorInputSchema = hexColorInputSchema;
export const accountTypeColorSchema = z.string().regex(hexColorPattern).nullable();

const paletteReferenceSchema = z.string().superRefine((value, context) => {
  const match = paletteReferencePattern.exec(value);
  if (!match) {
    context.addIssue({ code: 'custom', message: 'icon-color-reference' });
    return;
  }
  const [, paletteId, colorId] = match;
  if (paletteId!.length > 40 || colorId!.length > 40 || !iconPaletteColor(paletteId!, colorId!)) {
    context.addIssue({ code: 'custom', message: 'icon-color-reference' });
  }
});

export const colorReferenceSchema = z.union([z.literal('theme'), paletteReferenceSchema, hexColorInputSchema]);

export const archiveColorReferenceSchema = z.union([
  z.literal('theme'),
  paletteReferenceSchema,
  z.string().regex(hexColorPattern),
]);

export function sameColorReference(left: string | null | undefined, right: string | null | undefined): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (a === null || b === null) return a === b;
  if (hexColorPattern.test(a) && hexColorPattern.test(b)) return a.toLowerCase() === b.toLowerCase();
  return a === b;
}
