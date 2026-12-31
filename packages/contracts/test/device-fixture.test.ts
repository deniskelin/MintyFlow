import { describe, expect, test } from 'vitest';
import fixture from '../../../e2e/device-fixture.json' with { type: 'json' };
import { deviceListSchema } from '../src/index.js';

describe('e2e device fixture', () => {
  test('matches the current device list contract', () => {
    const parsed = deviceListSchema.parse(fixture);
    expect(parsed.devices).toHaveLength(1);
    expect(parsed.devices[0]).toMatchObject({ isCurrent: true, status: 'online', online: true, authorized: true });
  });
});
