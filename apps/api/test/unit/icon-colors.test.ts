import { describe, expect, test } from 'vitest';
import { defaultIconColor } from '../../src/icon-colors.js';

describe('icon color creation default', () => {
  test('new entries always default to the theme color', () => {
    expect(defaultIconColor()).toBe('theme');
  });
});
