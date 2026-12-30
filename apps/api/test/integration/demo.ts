import { expect, test } from 'vitest';
import {
  adminDemoPageSchema,
  demoSessionActiveSchema,
  demoSessionSchema,
  workspaceDataSchema,
} from '@mintyflow/contracts';
import { json, origin } from './http.js';

function demoCookie(response: Response) {
  const raw = response.headers.get('set-cookie') ?? '';
  const match = /(mintyflow_demo=[^;]+)/.exec(raw);
  expect(match, 'cookie демо-сессии').toBeTruthy();
  return match![1]!;
}

function demoPost(path: string, body: object, cookie = '') {
  return fetch(origin + '/api/demo/' + path, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function demoTests(adminCookie: () => string, adminPassword: string) {
  test('demo cabinet isolates data, resets with session id and is managed by admin', async () => {
    const started = await demoPost('start', {});
    expect(started.status).toBe(200);
    expect(started.headers.get('cache-control')).toBe('no-store');
    const session = await json(started.clone(), demoSessionActiveSchema);
    expect(session).toMatchObject({ active: true, fixture: 'family', debug: false });
    const cookie = demoCookie(started);

    const workspaceResponse = await fetch(origin + '/api/portfolios', {
      headers: { origin, cookie },
    });
    expect(workspaceResponse.status).toBe(200);
    const workspace = await json(workspaceResponse, workspaceDataSchema);
    expect(workspace.portfolios.length).toBeGreaterThanOrEqual(2);
    expect(workspace.onboarded).toBe(true);
    expect(workspace.intro?.hidden).toBe(true);

    expect((await fetch(origin + '/api/auth/session', { headers: { cookie } })).status).toBe(403);
    expect((await fetch(origin + '/api/portfolios/offline', { headers: { cookie } })).status).toBe(403);

    const adminPageResponse = await fetch(origin + '/api/admin/demo-sessions?status=ACTIVE', {
      headers: { origin, cookie: adminCookie() },
    });
    expect(adminPageResponse.status).toBe(200);
    const adminText = await adminPageResponse.clone().text();
    const adminPage = await json(adminPageResponse, adminDemoPageSchema);
    const listed = adminPage.items.find((item) => item.id === session.sessionId);
    expect(listed).toBeTruthy();
    expect(listed!.fixture).toBe('family');
    expect(listed!.counts.total).toBeGreaterThan(0);
    expect(listed!.approximateBytes).toBeGreaterThan(0);
    expect(adminText).not.toContain('tokenHash');
    expect(adminText).not.toContain('amount');

    const stale = await demoPost('end', { expectedSessionId: crypto.randomUUID() }, cookie);
    expect(stale.status).toBe(409);

    const reset = await demoPost('reset', { expectedSessionId: session.sessionId }, cookie);
    expect(reset.status).toBe(200);
    const resetSession = await json(reset.clone(), demoSessionActiveSchema);
    expect(resetSession.sessionId).not.toBe(session.sessionId);
    const resetCookie = demoCookie(reset);
    expect((await fetch(origin + '/api/portfolios', { headers: { origin, cookie } })).status).toBe(401);

    const lateReset = await demoPost('reset', { expectedSessionId: session.sessionId }, resetCookie);
    expect(lateReset.status).toBe(409);

    const terminated = await fetch(origin + '/api/admin/demo-sessions/' + resetSession.sessionId + '/terminate', {
      method: 'POST',
      headers: { origin, cookie: adminCookie(), 'content-type': 'application/json' },
      body: JSON.stringify({ password: adminPassword }),
    });
    expect(terminated.status).toBe(204);
    const after = await fetch(origin + '/api/demo/session', { headers: { cookie: resetCookie } });
    expect(after.status).toBe(200);
    const afterSession = demoSessionSchema.parse(await after.json());
    expect(afterSession.active).toBe(false);
  });
}
