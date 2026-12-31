import { readFileSync } from 'node:fs';

const fixture = JSON.parse(readFileSync(new URL('./device-fixture.json', import.meta.url), 'utf8'));

export function mockDeviceList() {
  return JSON.parse(JSON.stringify(fixture));
}
