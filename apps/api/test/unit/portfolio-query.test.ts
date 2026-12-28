import { describe, expect, test } from 'vitest';
import { requestedPortfolios } from '../../src/portfolio-query.js';

const first = '10000000-0000-4000-8000-000000000001';
const second = '10000000-0000-4000-8000-000000000002';

describe('portfolio query parsing', () => {
  test('keeps the legacy single value and parses repeated active ids', () => {
    expect(requestedPortfolios(undefined)).toEqual({ single: null, ids: [] });
    expect(requestedPortfolios('')).toEqual({ single: null, ids: [] });
    expect(requestedPortfolios(first)).toEqual({ single: first, ids: [first] });
    expect(requestedPortfolios([first, second, first])).toEqual({ single: null, ids: [first, second] });
    expect(requestedPortfolios([first, '', null])).toEqual({ single: null, ids: [first] });
  });

  test('rejects invalid portfolio query values', () => {
    expect(() => requestedPortfolios('bad')).toThrow();
    expect(() => requestedPortfolios([first, 'bad'])).toThrow();
    expect(() => requestedPortfolios({ value: first })).toThrow();
  });
});
