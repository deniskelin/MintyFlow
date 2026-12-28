import { describe, expect, test } from 'vitest';
import {
  apiContracts,
  findContract,
  findContractById,
  matchRouteAddress,
  portfolioRouteMount,
  routeAddress,
  routePathTemplate,
} from '../src/index.js';

const portfolioId = '00000000-0000-4000-8000-000000000001';
const operationId = '00000000-0000-4000-8000-000000000002';
const groupId = '00000000-0000-4000-8000-000000000003';

describe('route address builder', () => {
  test('every contract has a unique stable identity', () => {
    const seen = new Set<string>();
    for (const contract of apiContracts) {
      expect(contract.id).toBeTruthy();
      expect(seen.has(contract.id), contract.id).toBe(false);
      seen.add(contract.id);
      expect(findContractById(contract.id)).toBe(contract);
      expect(findContract(contract.method, contract.path)).toBe(contract);
    }
    expect(seen.size).toBe(apiContracts.length);
  });

  test('renders contract paths with encoded params and optional query', () => {
    expect(routeAddress('portfolios.projection', { params: { id: portfolioId } })).toBe(
      '/api/portfolios/' + portfolioId + '/projection',
    );
    expect(
      routeAddress('portfolios.projection', {
        params: { id: portfolioId },
        query: { date: '2026-12-01', today: '2026-12-19' },
      }),
    ).toBe('/api/portfolios/' + portfolioId + '/projection?date=2026-12-01&today=2026-12-19');
    expect(
      routeAddress('operations.confirm', {
        params: { portfolioId: 'a/b c', id: operationId },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe('/a%2Fb%20c/operations/' + operationId + '/confirm');
    expect(routeAddress('portfolios.workspace', { query: { date: '2026-12-01', today: '2026-12-19' } })).toBe(
      '/api/portfolios?date=2026-12-01&today=2026-12-19',
    );
    expect(routeAddress('health.get')).toBe('/api/health');
    expect(routePathTemplate('portfolios.workspace')).toBe('/api/portfolios');
    expect(routePathTemplate('operations.create')).toBe('/api/portfolios/:portfolioId/operations');
  });

  test('preserves query key order, number encoding and undefined skipping', () => {
    expect(
      routeAddress('portfolios.forecast', {
        query: {
          metric: 'free',
          months: 12,
          start: '2026-12-01',
          today: '2026-12-19',
          portfolio: undefined,
        },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe('/forecast?metric=free&months=12&start=2026-12-01&today=2026-12-19');
    expect(
      routeAddress('portfolios.analytics', {
        query: { from: '2026-12-01', to: '2026-12-31', today: '2026-12-19', portfolio: undefined },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe('/analytics?from=2026-12-01&to=2026-12-31&today=2026-12-19');
    expect(
      routeAddress('portfolios.analytics', {
        query: {
          from: '2026-12-01',
          to: '2026-12-31',
          today: '2026-12-19',
          portfolio: [portfolioId, operationId],
        },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe(
      '/analytics?from=2026-12-01&to=2026-12-31&today=2026-12-19&portfolio=' +
        portfolioId +
        '&portfolio=' +
        operationId,
    );
    expect(
      routeAddress('portfolios.spending', {
        query: { today: '2026-12-19', through: '2026-12-31' },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe('/spending?today=2026-12-19&through=2026-12-31');
    expect(
      routeAddress('portfolios.spending.byId', {
        params: { id: portfolioId },
        query: { today: '2026-12-19', through: '2026-12-31', before: undefined },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe('/' + portfolioId + '/spending?today=2026-12-19&through=2026-12-31');
    expect(routeAddress('portfolios.workspace', { query: {}, relativeTo: portfolioRouteMount })).toBe('');
    expect(
      routeAddress('snapshots.compare', {
        params: { portfolioId, id: operationId },
        query: { today: '2026-12-19', horizon: 12 },
        relativeTo: portfolioRouteMount,
      }),
    ).toBe('/' + portfolioId + '/snapshots/' + operationId + '/compare?today=2026-12-19&horizon=12');
  });

  test('matches route templates back to params', () => {
    expect(
      matchRouteAddress('operations.confirm', '/' + portfolioId + '/operations/' + operationId + '/confirm', {
        relativeTo: portfolioRouteMount,
      }),
    ).toEqual({ portfolioId, id: operationId });
    expect(
      matchRouteAddress('operations.confirm', '/' + portfolioId + '/operations/' + operationId + '/confirm', {
        relativeTo: portfolioRouteMount,
        caseInsensitive: true,
      }),
    ).toEqual({ portfolioId, id: operationId });
    expect(
      matchRouteAddress('transfers.create', '/TRANSFERS', {
        relativeTo: portfolioRouteMount,
        caseInsensitive: true,
      }),
    ).toEqual({});
    expect(
      matchRouteAddress('transfers.confirm', '/transfers/' + groupId + '/confirm', {
        relativeTo: portfolioRouteMount,
      }),
    ).toEqual({ group: groupId });
    expect(
      matchRouteAddress('operations.create', '/' + portfolioId + '/operations/extra', {
        relativeTo: portfolioRouteMount,
      }),
    ).toBeUndefined();
  });
});
