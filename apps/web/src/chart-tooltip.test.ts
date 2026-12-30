import { describe, expect, test } from 'vitest';
import { chartDayIndex, tooltipPosition } from './chart-tooltip';

describe('chartDayIndex', () => {
  test('selects exactly the day column under the pointer and clamps outside edges', () => {
    const box = { left: 100, width: 500 };
    expect(chartDayIndex(99, box, 5)).toBe(0);
    expect(chartDayIndex(100, box, 5)).toBe(0);
    expect(chartDayIndex(199, box, 5)).toBe(0);
    expect(chartDayIndex(200, box, 5)).toBe(1);
    expect(chartDayIndex(599, box, 5)).toBe(4);
    expect(chartDayIndex(700, box, 5)).toBe(4);
    expect(chartDayIndex(200, box, 0)).toBe(-1);
    expect(chartDayIndex(200, { left: 100, width: 0 }, 5)).toBe(-1);
  });
});

describe('tooltipPosition', () => {
  const viewport = { width: 600, height: 500 };

  test('centers the tooltip above the day vertical', () => {
    const position = tooltipPosition(
      { left: 100, top: 200, bottom: 345, width: 400 },
      50,
      { width: 100, height: 50 },
      viewport,
    );
    expect(position).toEqual({ left: 250, top: 142 });
  });

  test('keeps the tooltip inside the viewport at the left and right edges', () => {
    expect(
      tooltipPosition({ left: 8, top: 200, bottom: 345, width: 400 }, 0, { width: 120, height: 50 }, viewport),
    ).toEqual({ left: 8, top: 142 });
    expect(
      tooltipPosition({ left: 100, top: 200, bottom: 345, width: 500 }, 100, { width: 120, height: 50 }, viewport),
    ).toEqual({ left: 472, top: 142 });
  });

  test('places the tooltip below the chart when there is no room above', () => {
    expect(
      tooltipPosition({ left: 100, top: 20, bottom: 165, width: 400 }, 50, { width: 100, height: 50 }, viewport),
    ).toEqual({ left: 250, top: 173 });
  });

  test('clamps vertically when neither above nor below fits on screen', () => {
    expect(
      tooltipPosition(
        { left: 100, top: -20, bottom: 125, width: 400 },
        50,
        { width: 100, height: 100 },
        { width: 600, height: 200 },
      ),
    ).toEqual({ left: 250, top: 8 });
  });
});
