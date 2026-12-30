import { describe, expect, test } from 'vitest';
import { ROUTE_MESSAGES } from './screen-route';
import {
  START_SECTION_PATHS,
  canonicalScreenUrl,
  isInternalReturnTarget,
  isStartSection,
  normalizeReturnTarget,
  normalizeScreenQuery,
  normalizeScreenUrl,
  pathWithHash,
  queryParametersForRoute,
  resolveLaunchUrl,
  resolveScreenUrl,
  splitScreenUrl,
  startSectionPath,
  type QueryAvailability,
} from './screen-url';

const P = 'a1a1a1a1-1111-4111-8111-111111111111';
const P2 = 'b2b2b2b2-2222-4222-8222-222222222222';
const O = 'c3c3c3c3-3333-4333-8333-333333333333';
const O2 = 'd4d4d4d4-4444-4444-8444-444444444444';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const home = { key: 'home' } as const;
const operations = { key: 'operations' } as const;

describe('query-модель', () => {
  test('допустимые параметры зависят от маршрута', () => {
    expect(queryParametersForRoute(home)).toEqual(['launch', 'scope']);
    expect(queryParametersForRoute(operations)).toEqual(['operation', 'portfolio']);
    expect(queryParametersForRoute({ key: 'calendar' })).toEqual(['portfolio']);
    expect(queryParametersForRoute({ key: 'reports' })).toEqual(['portfolio']);
    expect(queryParametersForRoute({ key: 'report', report: 'plan' })).toEqual(['portfolio']);
    expect(queryParametersForRoute({ key: 'accounts' })).toEqual([]);
    expect(queryParametersForRoute({ key: 'settings' })).toEqual([]);
    expect(queryParametersForRoute({ key: 'settingsSection', section: 'account' })).toEqual([]);
    expect(queryParametersForRoute({ key: 'account', portfolioId: P, accountId: A })).toEqual([]);
    expect(queryParametersForRoute({ key: 'capabilities' })).toEqual(['portfolio']);
    expect(queryParametersForRoute({ key: 'newAccount', portfolioId: P })).toEqual(['base']);
    expect(queryParametersForRoute({ key: 'newPortfolio' })).toEqual([]);
    expect(queryParametersForRoute({ key: 'portfolioSettings', portfolioId: P })).toEqual([]);
  });

  test('маршруты устройств и журнала пропускают параметры расследования и фильтры', () => {
    const devices = queryParametersForRoute({ key: 'settingsSection', section: 'devices' });
    expect(devices).toEqual(expect.arrayContaining(['tab', 'actor', 'category', 'device', 'event', 'portfolio']));
    const journal = queryParametersForRoute({ key: 'adminSection', section: 'journal' });
    expect(journal).toEqual(expect.arrayContaining(['actor', 'targetType', 'event', 'page']));
    expect(journal).not.toContain('tab');
    const admin = queryParametersForRoute({ key: 'admin' });
    expect(admin).toEqual(expect.arrayContaining(['user', 'actor', 'targetType']));
    expect(queryParametersForRoute({ key: 'settingsSection', section: 'account' })).not.toContain('category');

    const normalized = normalizeScreenQuery(
      { key: 'settingsSection', section: 'devices' },
      `?tab=journal&tab=journal&page=1&portfolio=${P.toUpperCase()}&category=operations&category=security&category=operations&actor=self&targetType=device&unknown=1`,
    );
    expect(normalized.state).toMatchObject({
      tab: 'journal',
      page: 1,
      portfolio: [P],
      categories: ['operations', 'security'],
      actors: ['self'],
      targetTypes: ['device'],
    });
    expect(normalized.search).toBe(
      `?actor=self&category=operations&category=security&portfolio=${P}&tab=journal&targetType=device`,
    );
    expect(normalized.changes).toContainEqual({ kind: 'query', parameter: 'unknown', reason: 'unknown' });
    const withEvent = normalizeScreenQuery(
      { key: 'settingsSection', section: 'devices' },
      '?tab=journal&event=12345678901234567890',
    );
    expect(withEvent.state.event).toBe('12345678901234567890');
    expect(withEvent.search).toBe('?event=12345678901234567890&tab=journal');

    const canonicalDevices = normalizeScreenQuery(
      { key: 'settingsSection', section: 'devices' },
      '?tab=devices&page=2&q=%20операция%20',
    );
    expect(canonicalDevices.state.tab).toBeNull();
    expect(canonicalDevices.state.q).toBe('операция');
    expect(canonicalDevices.search).toBe('?page=2&q=%D0%BE%D0%BF%D0%B5%D1%80%D0%B0%D1%86%D0%B8%D1%8F');

    const invalid = normalizeScreenQuery(
      { key: 'admin' },
      '?actor=bad&targetType=unknown&from=2026-12-02&to=2026-12-01',
    );
    expect(invalid.state.actors).toEqual([]);
    expect(invalid.state.targetTypes).toEqual([]);
    expect(invalid.state.from).toBeNull();
    expect(invalid.state.to).toBeNull();
  });

  test('capabilities принимает одиночный portfolio, а newAccount — base=LOAN', () => {
    const single = normalizeScreenQuery({ key: 'capabilities' }, `?portfolio=${P}`);
    expect(single.state.portfolio).toEqual([P]);
    expect(single.search).toBe(`?portfolio=${P}`);
    const duplicate = normalizeScreenQuery({ key: 'capabilities' }, `?portfolio=${P}&portfolio=${P}`);
    expect(duplicate.state.portfolio).toEqual([P]);
    expect(duplicate.search).toBe(`?portfolio=${P}`);
    const conflict = normalizeScreenQuery({ key: 'capabilities' }, `?portfolio=${P}&portfolio=${P2}`);
    expect(conflict.state.portfolio).toEqual([]);
    expect(conflict.search).toBe('');
    expect(conflict.messages).toContain(ROUTE_MESSAGES.portfolioSelectionChanged);
    const unavailable = normalizeScreenQuery({ key: 'capabilities' }, `?portfolio=${P}`, {
      isPortfolioActive: () => false,
    });
    expect(unavailable.state.portfolio).toEqual([]);
    expect(unavailable.messages).toContain(ROUTE_MESSAGES.portfolioNotFound);

    const base = normalizeScreenQuery({ key: 'newAccount', portfolioId: P }, '?base=LOAN');
    expect(base.state.base).toBe('LOAN');
    expect(base.search).toBe('?base=LOAN');
    const invalidBase = normalizeScreenQuery({ key: 'newAccount', portfolioId: P }, '?base=CREDIT');
    expect(invalidBase.state.base).toBeNull();
    expect(invalidBase.search).toBe('');
    expect(invalidBase.messages).toContain(ROUTE_MESSAGES.invalidBase);
    const elsewhereBase = normalizeScreenQuery({ key: 'newPortfolio' }, '?base=LOAN');
    expect(elsewhereBase.changes).toContainEqual({ kind: 'query', parameter: 'base', reason: 'disallowed' });
  });

  test('scope на Главной: нижний регистр, дедупликация, сортировка, удаление невалидных', () => {
    const result = normalizeScreenQuery(home, `?scope=${P2.toUpperCase()}&scope=${P}&scope=${P}&scope=bad&scope=`);
    expect(result.search).toBe(`?scope=${P}&scope=${P2}`);
    expect(result.state.scope).toEqual([P, P2]);
    expect(result.changed).toBe(true);
    expect(result.messages).toContain(ROUTE_MESSAGES.portfolioNotFound);
    expect(result.messages).toContain(ROUTE_MESSAGES.portfolioSelectionChanged);
    expect(result.changes.map((change) => change.reason)).toEqual(
      expect.arrayContaining(['lowercase', 'duplicate', 'invalid-uuid', 'sorted']),
    );
  });

  test('недоступные и архивные значения выборки удаляются с сообщением', () => {
    const availability: QueryAvailability = { activePortfolios: [P] };
    const result = normalizeScreenQuery(home, `?scope=${P2}&scope=${P}`, availability);
    expect(result.search).toBe(`?scope=${P}`);
    expect(result.state.scope).toEqual([P]);
    expect(result.changed).toBe(true);
    expect(result.messages).toEqual([ROUTE_MESSAGES.portfolioNotFound]);
    expect(result.changes).toContainEqual({ kind: 'query', parameter: 'scope', reason: 'unavailable' });
  });

  test('если допустимых значений не осталось, параметр исчезает', () => {
    const result = normalizeScreenQuery(home, `?scope=${P2}`, {
      isPortfolioActive: (id) => id === P,
    });
    expect(result.search).toBe('');
    expect(result.state.scope).toEqual([]);
    expect(result.changed).toBe(true);
    expect(result.messages).toEqual([ROUTE_MESSAGES.portfolioNotFound]);
  });

  test('portfolio действует на Операциях, Календаре, Отчётах и отчёте', () => {
    const routes = [
      operations,
      { key: 'calendar' } as const,
      { key: 'reports' } as const,
      { key: 'report', report: 'plan' } as const,
    ];
    for (const route of routes) {
      const result = normalizeScreenQuery(route, `?portfolio=${P2}&portfolio=${P}`);
      expect(result.search).toBe(`?portfolio=${P}&portfolio=${P2}`);
      expect(result.state.portfolio).toEqual([P, P2]);
    }
  });

  test('portfolio на корне не создаёт выборку Главной', () => {
    const result = normalizeScreenQuery(home, `?portfolio=${P}`);
    expect(result.search).toBe('');
    expect(result.state.portfolio).toEqual([]);
    expect(result.changes).toContainEqual({ kind: 'query', parameter: 'portfolio', reason: 'disallowed' });
  });

  test('scope не действует на других маршрутах, а параметры вне модели удаляются', () => {
    const result = normalizeScreenQuery(operations, `?scope=${P}&filter=all&sort=desc`);
    expect(result.search).toBe('');
    expect(result.changes).toEqual(
      expect.arrayContaining([
        { kind: 'query', parameter: 'scope', reason: 'disallowed' },
        { kind: 'query', parameter: 'filter', reason: 'unknown' },
        { kind: 'query', parameter: 'sort', reason: 'unknown' },
      ]),
    );
  });

  test('одиночный operation: одинаковые повторы схлопываются, конфликт удаляется с сообщением', () => {
    const same = normalizeScreenQuery(operations, `?operation=${O.toUpperCase()}&operation=${O.toUpperCase()}`);
    expect(same.search).toBe(`?operation=${O}`);
    expect(same.state.operation).toBe(O);
    expect(same.messages).toEqual([]);
    expect(same.changes.map((change) => change.reason)).toEqual(expect.arrayContaining(['lowercase', 'duplicate']));

    const conflict = normalizeScreenQuery(operations, `?operation=${O}&operation=${O2}`);
    expect(conflict.search).toBe('');
    expect(conflict.state.operation).toBeNull();
    expect(conflict.messages).toEqual([ROUTE_MESSAGES.operationNotFound]);
    expect(conflict.changes).toContainEqual({
      kind: 'query',
      parameter: 'operation',
      reason: 'conflicting-operation',
    });

    const invalid = normalizeScreenQuery(operations, '?operation=');
    expect(invalid.search).toBe('');
    expect(invalid.messages).toEqual([ROUTE_MESSAGES.operationNotFound]);
    expect(invalid.changes).toContainEqual({
      kind: 'query',
      parameter: 'operation',
      reason: 'invalid-operation',
    });
  });

  test('недоступная операция удаляется с сообщением, допустимая выборка сохраняется', () => {
    const result = normalizeScreenQuery(operations, `?portfolio=${P}&operation=${O}`, {
      isOperationAvailable: () => false,
    });
    expect(result.search).toBe(`?portfolio=${P}`);
    expect(result.state.operation).toBeNull();
    expect(result.messages).toEqual([ROUTE_MESSAGES.operationNotFound]);
    expect(result.changes).toContainEqual({
      kind: 'query',
      parameter: 'operation',
      reason: 'unavailable-operation',
    });
  });

  test('доступность операции проверяется по нормализованной выборке целевого адреса', () => {
    const queryAvailability: QueryAvailability = {
      activePortfolios: [P, P2],
      isOperationAvailable: (id, selection) => id === O && (!selection.length || selection.includes(P2)),
    };
    const resolve = (suffix: string) =>
      resolveScreenUrl(`/operations?operation=${O}${suffix}`, { queryAvailability });
    expect(resolve('&portfolio=' + P).query.state.operation).toBeNull();
    expect(resolve('&portfolio=' + P2.toUpperCase()).query.state.operation).toBe(O);
    expect(resolve('').query.state.operation).toBe(O);
  });

  test('operation вне Операций считается неизвестным и удаляется', () => {
    const result = normalizeScreenQuery({ key: 'calendar' }, `?operation=${O}`);
    expect(result.search).toBe('');
    expect(result.state.operation).toBeNull();
    expect(result.messages).toEqual([]);
    expect(result.changes).toContainEqual({ kind: 'query', parameter: 'operation', reason: 'disallowed' });
  });

  test('launch допустим только как 1 на корне', () => {
    expect(normalizeScreenQuery(home, '?launch=1').search).toBe('?launch=1');
    expect(normalizeScreenQuery(home, '?launch=1').state.launch).toBe(true);

    const repeated = normalizeScreenQuery(home, '?launch=1&launch=1');
    expect(repeated.search).toBe('?launch=1');
    expect(repeated.state.launch).toBe(true);
    expect(repeated.changes).toContainEqual({ kind: 'query', parameter: 'launch', reason: 'duplicate' });

    const conflicting = normalizeScreenQuery(home, '?launch=1&launch=2');
    expect(conflicting.search).toBe('');
    expect(conflicting.state.launch).toBe(false);
    expect(conflicting.messages).toEqual([]);

    for (const search of ['?launch=2', '?launch=', '?launch']) {
      const result = normalizeScreenQuery(home, search);
      expect(result.search).toBe('');
      expect(result.state.launch).toBe(false);
      expect(result.changes).toContainEqual({ kind: 'query', parameter: 'launch', reason: 'invalid-launch' });
    }

    const elsewhere = normalizeScreenQuery(operations, '?launch=1');
    expect(elsewhere.search).toBe('');
    expect(elsewhere.state.launch).toBe(false);
    expect(elsewhere.changes).toContainEqual({ kind: 'query', parameter: 'launch', reason: 'disallowed' });
  });

  test('имена параметров идут по алфавиту, изменение порядка отмечается', () => {
    const result = normalizeScreenQuery(home, `?scope=${P}&launch=1`);
    expect(result.search).toBe(`?launch=1&scope=${P}`);
    expect(result.changed).toBe(true);
    expect(result.changes).toContainEqual({ kind: 'query', parameter: '', reason: 'order' });

    const operation = normalizeScreenQuery(operations, `?portfolio=${P}&operation=${O}`);
    expect(operation.search).toBe(`?operation=${O}&portfolio=${P}`);
  });

  test('канонический query не меняется без необходимости', () => {
    const unchanged = normalizeScreenQuery(home, `?scope=${P}`);
    expect(unchanged.changed).toBe(false);
    expect(unchanged.changes).toEqual([]);
    expect(unchanged.search).toBe(`?scope=${P}`);
  });
});

describe('канонический URL и нормализация', () => {
  test('разбор адреса делит путь, query и hash', () => {
    expect(splitScreenUrl(`/operations?portfolio=${P}#fragment`)).toEqual({
      pathname: '/operations',
      search: `?portfolio=${P}`,
      hash: '#fragment',
    });
    expect(splitScreenUrl('/')).toEqual({ pathname: '/', search: '', hash: '' });
  });

  test('canonicalScreenUrl собирает путь, нормализованный query и hash', () => {
    const built = canonicalScreenUrl(operations, {
      query: new URLSearchParams([['portfolio', P]]),
      hash: '#fragment',
    });
    expect(built.url).toBe(`/operations?portfolio=${P}#fragment`);
    expect(built.path).toBe('/operations');
    expect(built.search).toBe(`?portfolio=${P}`);
    expect(built.hash).toBe('#fragment');
    expect(built.changed).toBe(false);
    expect(built.message).toBeNull();
    expect(built.query.state.portfolio).toEqual([P]);

    const invalid = canonicalScreenUrl(home, { query: 'scope=bad' });
    expect(invalid.url).toBe('/');
    expect(invalid.changed).toBe(true);
    expect(invalid.message).toBe(ROUTE_MESSAGES.portfolioNotFound);

    const hashOnly = canonicalScreenUrl({ key: 'settings' }, { hash: 'fragment' });
    expect(hashOnly.url).toBe('/settings#fragment');
  });

  test('no-match сохраняет hash и допустимые для найденного экрана параметры', () => {
    const result = resolveScreenUrl(`/operations/foo?portfolio=${P}#fragment`);
    expect(result.url).toBe(`/operations?portfolio=${P}#fragment`);
    expect(result.path).toBe('/operations');
    expect(result.route).toEqual({ key: 'operations' });
    expect(result.message).toBe(ROUTE_MESSAGES.screenNotFound);
    expect(result.replace).toBe(true);
    expect(result.hash).toBe('#fragment');
    expect(result.query.state.portfolio).toEqual([P]);

    expect(resolveScreenUrl('/reports/summary/foo').url).toBe('/reports');
    expect(resolveScreenUrl('/settings/account/foo').url).toBe('/settings/account');
    expect(resolveScreenUrl(`/accounts/${P}/${A}/foo#fragment`).url).toBe(`/accounts/${P}/${A}#fragment`);
  });

  test('неподходящие для целевого экрана параметры удаляются при no-match', () => {
    const result = resolveScreenUrl(`/operations/foo?scope=${P}&operation=${O}&portfolio=${P}#fragment`);
    expect(result.url).toBe(`/operations?operation=${O}&portfolio=${P}#fragment`);
  });

  test('приводит UUID в пути и query к нижнему регистру заменой записи', () => {
    const accountUpper = A.toUpperCase();
    const result = resolveScreenUrl(`/accounts/${P.toUpperCase()}/${accountUpper}#fragment`);
    expect(result.url).toBe(`/accounts/${P}/${A}#fragment`);
    expect(result.replace).toBe(true);
    expect(result.message).toBeNull();

    const operationsResult = resolveScreenUrl(`/operations?portfolio=${P.toUpperCase()}`);
    expect(operationsResult.url).toBe(`/operations?portfolio=${P}`);
    expect(operationsResult.replace).toBe(true);
  });

  test('базовые адреса перенаправляются без потери hash и с replace', () => {
    const section = resolveScreenUrl(`/accounts/${P}/${A}/settings/main#fragment`);
    expect(section.url).toBe(`/accounts/${P}/${A}/settings#fragment`);
    expect(section.replace).toBe(true);
    expect(section.message).toBeNull();

    const report = resolveScreenUrl('/reports/summary#fragment');
    expect(report.url).toBe('/reports#fragment');
    expect(report.replace).toBe(true);
    expect(report.message).toBeNull();
  });

  test('нормализация сохраняет необработанный hash с percent-кодированием', () => {
    const hash = '#invite=token&tgWebAppData=a%26b%3Dc';
    const result = resolveScreenUrl(`/?scope=${P}&keep=1${hash}`);
    expect(result.url).toBe(`/?scope=${P}${hash}`);
    expect(result.hash).toBe(hash);
  });

  test('resolveScreenUrl сообщает, что изменилось, и не требует замены для канонического адреса', () => {
    const unchanged = resolveScreenUrl(`/operations?portfolio=${P}#fragment`);
    expect(unchanged.replace).toBe(false);
    expect(unchanged.changed).toBe(false);
    expect(unchanged.changes).toEqual([]);

    const changed = resolveScreenUrl(`/OPERATIONS?portfolio=${P.toUpperCase()}&filter=all#fragment`);
    expect(changed.replace).toBe(true);
    expect(changed.url).toBe(`/operations?portfolio=${P}#fragment`);
    expect(changed.changes.map((change) => change.reason)).toEqual(
      expect.arrayContaining(['case', 'lowercase', 'unknown']),
    );
  });

  test('normalizeScreenUrl является синонимом resolveScreenUrl', () => {
    const result = normalizeScreenUrl('/foo?x=1#fragment');
    expect(result.url).toBe('/#fragment');
    expect(result.message).toBe(ROUTE_MESSAGES.screenNotFound);
  });
});

describe('стартовый раздел и launch=1', () => {
  test('отображает start в адрес запуска и обрабатывает неизвестное значение', () => {
    expect(START_SECTION_PATHS).toEqual({
      overview: '/',
      accounts: '/accounts',
      operations: '/operations',
      forecast: '/calendar',
      analytics: '/reports',
    });
    expect(startSectionPath('overview')).toBe('/');
    expect(startSectionPath('accounts')).toBe('/accounts');
    expect(startSectionPath('operations')).toBe('/operations');
    expect(startSectionPath('forecast')).toBe('/calendar');
    expect(startSectionPath('analytics')).toBe('/reports');
    expect(startSectionPath('unknown')).toBe('/');
    expect(startSectionPath(null)).toBe('/');
    expect(startSectionPath(undefined)).toBe('/');
    expect(isStartSection('forecast')).toBe(true);
    expect(isStartSection('calendar')).toBe(false);
  });

  test('недоступный стартовый раздел открывает главную', () => {
    expect(startSectionPath('accounts', { accounts: false })).toBe('/');
    expect(startSectionPath('operations', { operations: false })).toBe('/');
    expect(startSectionPath('forecast', { calendar: false })).toBe('/');
    expect(startSectionPath('analytics', { reports: false })).toBe('/');
    expect(startSectionPath('forecast', { calendar: true })).toBe('/calendar');
  });

  test('launch=1 на корне открывает стартовый раздел и потребляется', () => {
    expect(resolveLaunchUrl('/?launch=1', { start: 'overview' })).toMatchObject({
      url: '/',
      path: '/',
      launched: true,
      replace: true,
    });
    expect(resolveLaunchUrl('/?launch=1', { start: 'accounts' })).toMatchObject({
      url: '/accounts',
      path: '/accounts',
      route: { key: 'accounts' },
      launched: true,
      replace: true,
    });
    expect(resolveLaunchUrl('/?launch=1', { start: 'forecast' }).url).toBe('/calendar');
    expect(resolveLaunchUrl('/?launch=1', { start: 'analytics' }).url).toBe('/reports');
    expect(resolveLaunchUrl('/?launch=1', { start: 'unknown' }).url).toBe('/');
    expect(resolveLaunchUrl('/?launch=1', { start: 'accounts', startAvailability: { accounts: false } }).url).toBe(
      '/',
    );
    expect(resolveLaunchUrl('/?launch=1&launch=1', { start: 'operations' }).url).toBe('/operations');
  });

  test('недопустимый launch удаляется без применения стартового раздела', () => {
    expect(resolveLaunchUrl('/?launch=2', { start: 'accounts' })).toMatchObject({
      url: '/',
      path: '/',
      launched: false,
      replace: true,
    });
    expect(resolveLaunchUrl('/?launch=1&launch=2', { start: 'accounts' })).toMatchObject({
      url: '/',
      launched: false,
      replace: true,
    });
    expect(resolveLaunchUrl('/?launch=', { start: 'accounts' })).toMatchObject({
      url: '/',
      launched: false,
      replace: true,
    });
    expect(resolveLaunchUrl('/operations?launch=1', { start: 'accounts' })).toMatchObject({
      url: '/operations',
      path: '/operations',
      launched: false,
      replace: true,
    });
  });

  test('launch вне корня удаляется без применения стартового раздела', () => {
    expect(resolveLaunchUrl('/foo?launch=1', { start: 'accounts' })).toMatchObject({
      url: '/',
      path: '/',
      launched: false,
      replace: true,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveLaunchUrl('/foo/bar?launch=1', { start: 'accounts' })).toMatchObject({
      url: '/',
      launched: false,
      replace: true,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveLaunchUrl('/foo?launch=1&unknown=1', { start: 'accounts' })).toMatchObject({
      url: '/',
      launched: false,
      replace: true,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveLaunchUrl(`/foo?launch=1&scope=${P}`, { start: 'accounts' })).toMatchObject({
      url: `/?scope=${P}`,
      launched: false,
      replace: true,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveLaunchUrl('/foo?launch=2', { start: 'accounts' })).toMatchObject({
      url: '/',
      launched: false,
      replace: true,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveLaunchUrl('/operations?launch=2', { start: 'accounts' })).toMatchObject({
      url: '/operations',
      launched: false,
      replace: true,
    });
    expect(resolveLaunchUrl('/?launch=1&unknown=1', { start: 'accounts' })).toMatchObject({
      url: '/accounts',
      launched: true,
      replace: true,
    });
    const rules = resolveLaunchUrl(`/accounts/${P}/${A}/settings/rules?launch=1`, { start: 'accounts' });
    expect(rules.url).toBe(`/accounts/${P}/${A}/settings/rules`);
    expect(rules.launched).toBe(false);
  });

  test('pathWithHash сохраняет hash для редиректа', () => {
    expect(pathWithHash('/', '#fragment')).toBe('/#fragment');
    expect(pathWithHash('/accounts', 'fragment')).toBe('/accounts#fragment');
    expect(pathWithHash('/', '')).toBe('/');
  });

  test('глубокая ссылка, приглашение или цель возврата важнее стартового раздела', () => {
    const scope = resolveLaunchUrl(`/?launch=1&scope=${P}#fragment`, { start: 'accounts' });
    expect(scope).toMatchObject({
      url: `/?scope=${P}#fragment`,
      path: '/',
      launched: false,
      replace: true,
    });

    const invite = resolveLaunchUrl('/?launch=1#invite=token', { start: 'accounts' });
    expect(invite).toMatchObject({
      url: '/#invite=token',
      launched: false,
      replace: true,
    });

    const target = resolveLaunchUrl('/?launch=1', { start: 'accounts', hasReturnTarget: true });
    expect(target).toMatchObject({ url: '/', launched: false, replace: true });
  });

  test('служебный hash Telegram не мешает запуску и сохраняется', () => {
    const result = resolveLaunchUrl('/?launch=1#tgWebAppData=x', { start: 'accounts' });
    expect(result).toMatchObject({
      url: '/accounts#tgWebAppData=x',
      path: '/accounts',
      hash: '#tgWebAppData=x',
      launched: true,
      replace: true,
    });
  });

  test('без launch возвращает канонический адрес и не применяет стартовый раздел', () => {
    const result = resolveLaunchUrl(`/operations?portfolio=${P}#fragment`, { start: 'accounts' });
    expect(result).toMatchObject({
      url: `/operations?portfolio=${P}#fragment`,
      path: '/operations',
      launched: false,
      replace: false,
    });
  });
});

describe('возврат после входа', () => {
  test('принимает внутренний путь и сохраняет query и hash', () => {
    const target = normalizeReturnTarget('/operations?operation=1&portfolio=2#invite=token');
    expect(target).toEqual({
      path: '/operations',
      search: '?operation=1&portfolio=2',
      hash: '#invite=token',
      url: '/operations?operation=1&portfolio=2#invite=token',
      changed: false,
    });
    expect(isInternalReturnTarget('/settings/account')).toBe(true);
  });

  test('нормализует сегменты пути и сообщает об изменении', () => {
    const target = normalizeReturnTarget('/accounts/../operations?x=1#fragment');
    expect(target).not.toBeNull();
    expect(target?.path).toBe('/operations');
    expect(target?.search).toBe('?x=1');
    expect(target?.hash).toBe('#fragment');
    expect(target?.url).toBe('/operations?x=1#fragment');
    expect(target?.changed).toBe(true);
  });

  test('отклоняет внешние адреса и опасные формы', () => {
    const invalid = [
      'https://evil.example/',
      'http://evil.example/path',
      '//evil.example/path',
      '/\\evil.example/path',
      '/..//evil.example/path',
      'javascript:alert(1)',
      'mailto:user@example.com',
      'operations',
      '',
      '/path\nnext',
      '/path\u0000',
      null,
      undefined,
      42,
      {},
    ];
    for (const value of invalid) {
      expect(normalizeReturnTarget(value)).toBeNull();
      expect(isInternalReturnTarget(value)).toBe(false);
    }
  });

  test('корень и адрес с параметрами остаются внутренними', () => {
    expect(normalizeReturnTarget('/')).toEqual({
      path: '/',
      search: '',
      hash: '',
      url: '/',
      changed: false,
    });
    expect(normalizeReturnTarget('/settings/account?x=1#h')).not.toBeNull();
  });
});
