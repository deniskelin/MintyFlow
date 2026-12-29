import { describe, expect, test } from 'vitest';
import {
  ROUTE_MESSAGES,
  parseScreenPath,
  resolveScreenPath,
  screenRouteAncestors,
  screenRouteHref,
  screenRoutePath,
  screenRouteSegment,
  type RouteAvailability,
  type ScreenRoute,
} from './screen-route';

const P = 'a1a1a1a1-1111-4111-8111-111111111111';
const P2 = 'b2b2b2b2-2222-4222-8222-222222222222';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('дерево экранов и канонические пути', () => {
  test('строит канонический путь и href для каждого маршрута', () => {
    const cases: readonly [ScreenRoute, string][] = [
      [{ key: 'home' }, '/'],
      [{ key: 'capabilities' }, '/capabilities'],
      [{ key: 'notifications' }, '/notifications'],
      [{ key: 'operations' }, '/operations'],
      [{ key: 'calendar' }, '/calendar'],
      [{ key: 'accounts' }, '/accounts'],
      [{ key: 'newPortfolio' }, '/accounts/new'],
      [{ key: 'portfolio', portfolioId: P }, `/accounts/${P}`],
      [{ key: 'portfolioSettings', portfolioId: P }, `/accounts/${P}/settings`],
      [{ key: 'newAccount', portfolioId: P }, `/accounts/${P}/new`],
      [{ key: 'account', portfolioId: P, accountId: A }, `/accounts/${P}/${A}`],
      [{ key: 'accountSettings', portfolioId: P, accountId: A }, `/accounts/${P}/${A}/settings`],
      [
        { key: 'accountSection', portfolioId: P, accountId: A, section: 'rules' },
        `/accounts/${P}/${A}/settings/rules`,
      ],
      [{ key: 'reports' }, '/reports'],
      [{ key: 'report', report: 'plan' }, '/reports/plan'],
      [{ key: 'settings' }, '/settings'],
      [{ key: 'settingsSection', section: 'notifications' }, '/settings/notifications'],
      [{ key: 'settingsSection', section: 'telegram' }, '/settings/telegram'],
      [{ key: 'settingsSection', section: 'account' }, '/settings/account'],
      [{ key: 'settingsSection', section: 'data' }, '/settings/data'],
    ];
    for (const [route, path] of cases) {
      expect(screenRoutePath(route)).toBe(path);
      expect(screenRouteHref(route)).toBe(path);
      expect(parseScreenPath(path)).toEqual(route);
    }
  });

  test('возвращает устойчивые сегменты и путь предков от корня до текущего экрана', () => {
    const route: ScreenRoute = { key: 'accountSection', portfolioId: P, accountId: A, section: 'rules' };
    const ancestors = screenRouteAncestors(route);
    expect(ancestors.map((node) => node.key)).toEqual([
      'home',
      'accounts',
      'portfolio',
      'account',
      'accountSettings',
      'accountSection',
    ]);
    expect(ancestors.map((node) => node.href)).toEqual([
      '/',
      '/accounts',
      `/accounts/${P}`,
      `/accounts/${P}/${A}`,
      `/accounts/${P}/${A}/settings`,
      `/accounts/${P}/${A}/settings/rules`,
    ]);
    expect(ancestors.map((node) => node.segment)).toEqual([null, 'accounts', P, A, 'settings', 'rules']);
    expect(ancestors.map((node) => node.current)).toEqual([false, false, false, false, false, true]);
    expect(screenRouteSegment(route)).toBe('rules');
  });

  test('цепочки отчёта, раздела настроек и главной не дублируют экран', () => {
    expect(screenRouteAncestors({ key: 'home' }).map((node) => node.href)).toEqual(['/']);
    expect(screenRouteAncestors({ key: 'report', report: 'credit' }).map((node) => node.href)).toEqual([
      '/',
      '/reports',
      '/reports/credit',
    ]);
    expect(screenRouteAncestors({ key: 'adminSection', section: 'journal' }).map((node) => node.href)).toEqual([
      '/',
      '/admin',
      '/admin/journal',
    ]);
    expect(screenRouteAncestors({ key: 'operations' }).map((node) => node.current)).toEqual([false, true]);
  });

  test('новые маршруты имеют предков и не смешивают статические сегменты с UUID', () => {
    expect(screenRouteAncestors({ key: 'capabilities' }).map((node) => node.href)).toEqual(['/', '/capabilities']);
    expect(screenRouteAncestors({ key: 'newPortfolio' }).map((node) => node.href)).toEqual([
      '/',
      '/accounts',
      '/accounts/new',
    ]);
    expect(screenRouteAncestors({ key: 'portfolioSettings', portfolioId: P }).map((node) => node.href)).toEqual([
      '/',
      '/accounts',
      `/accounts/${P}`,
      `/accounts/${P}/settings`,
    ]);
    expect(screenRouteAncestors({ key: 'newAccount', portfolioId: P }).map((node) => node.href)).toEqual([
      '/',
      '/accounts',
      `/accounts/${P}`,
      `/accounts/${P}/new`,
    ]);
    expect(resolveScreenPath(`/accounts/${P}/new`).route).toEqual({ key: 'newAccount', portfolioId: P });
    expect(resolveScreenPath(`/accounts/${P}/settings`).route).toEqual({
      key: 'portfolioSettings',
      portfolioId: P,
    });
    expect(resolveScreenPath('/accounts/NEW').path).toBe('/accounts/new');
    expect(resolveScreenPath('/ACCOUNTS/').path).toBe('/accounts');
    expect(resolveScreenPath(`/accounts/${P}/categories`).message).toBe(ROUTE_MESSAGES.screenNotFound);
    expect(resolveScreenPath(`/accounts/${P}/categories/new`).message).toBe(ROUTE_MESSAGES.screenNotFound);
  });
});

describe('разбор и канонизация пути', () => {
  test('приводит UUID и ключи к нижнему регистру и убирает завершающую косую черту', () => {
    const upperPortfolio = P.toUpperCase();
    const upperAccount = A.toUpperCase();
    const slash = resolveScreenPath(`/accounts/${upperPortfolio}/${upperAccount}/SETTINGS/RULES/`);
    expect(slash.path).toBe(`/accounts/${P}/${A}/settings/rules`);
    expect(slash.message).toBeNull();
    expect(slash.replace).toBe(true);
    expect(slash.changes.map((change) => change.reason)).toEqual(
      expect.arrayContaining(['trailing-slash', 'case', 'uuid-case']),
    );

    const operations = resolveScreenPath('/OPERATIONS/');
    expect(operations.path).toBe('/operations');
    expect(operations.replace).toBe(true);
  });

  test('канонический адрес без изменений не требует замены записи', () => {
    const resolved = resolveScreenPath(`/accounts/${P}/${A}/settings/rules`);
    expect(resolved.message).toBeNull();
    expect(resolved.replace).toBe(false);
    expect(resolved.changes).toEqual([]);
  });

  test('базовый раздел счёта и базовый отчёт ведут на базовые адреса', () => {
    const section = resolveScreenPath(`/accounts/${P}/${A}/settings/main`);
    expect(section.route).toEqual({ key: 'accountSettings', portfolioId: P, accountId: A });
    expect(section.path).toBe(`/accounts/${P}/${A}/settings`);
    expect(section.message).toBeNull();
    expect(section.replace).toBe(true);

    const report = resolveScreenPath('/reports/summary');
    expect(report.route).toEqual({ key: 'reports' });
    expect(report.path).toBe('/reports');
    expect(report.message).toBeNull();
    expect(report.replace).toBe(true);
  });

  test('/settings — список разделов, /settings/account — обычный раздел без редиректа', () => {
    const root = resolveScreenPath('/settings');
    expect(root.route).toEqual({ key: 'settings' });
    expect(root.replace).toBe(false);
    expect(root.message).toBeNull();

    const account = resolveScreenPath('/settings/account', { isAdmin: true });
    expect(account.route).toEqual({ key: 'settingsSection', section: 'account' });
    expect(account.replace).toBe(false);
    expect(account.message).toBeNull();

    const data = resolveScreenPath('/settings/data', {
      isSettingsSectionAvailable: (section) => section === 'data',
    });
    expect(data.route).toEqual({ key: 'settingsSection', section: 'data' });
    expect(data.path).toBe('/settings/data');
    expect(data.replace).toBe(false);
    expect(data.message).toBeNull();
    expect(resolveScreenPath('/settings/data', { isSettingsSectionAvailable: () => false }).message).toBe(
      ROUTE_MESSAGES.sectionUnavailable,
    );
  });

  test('разбор с проверкой ключей возвращает undefined для специальных и лишних сегментов', () => {
    expect(parseScreenPath('/settings/foo')).toBeUndefined();
    expect(parseScreenPath('/reports/foo')).toBeUndefined();
    expect(parseScreenPath('/accounts/not-a-uuid')).toBeUndefined();
    expect(parseScreenPath('/operations/foo')).toBeUndefined();
    expect(parseScreenPath(`/accounts/${P}/${A}/settings/unknown`)).toBeUndefined();
    expect(parseScreenPath('/reports/summary/foo')).toBeUndefined();
  });
});

describe('специальные редиректы и общее правило no-match', () => {
  test('неизвестный или чужой портфель ведёт на /accounts с сообщением', () => {
    const resolved = resolveScreenPath(`/accounts/${P2}`, {
      isPortfolioAvailable: (id) => id === P,
    });
    expect(resolved.path).toBe('/accounts');
    expect(resolved.route).toEqual({ key: 'accounts' });
    expect(resolved.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
    expect(resolved.replace).toBe(true);
    expect(resolved.changes.some((change) => change.reason === 'special-redirect')).toBe(true);
  });

  test('невалидный UUID портфеля считается недоступной сущностью', () => {
    const resolved = resolveScreenPath('/accounts/bad/settings');
    expect(resolved.path).toBe('/accounts');
    expect(resolved.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
  });

  test('неизвестный счёт или счёт из другого портфеля ведёт на /accounts/{portfolioId}', () => {
    const resolved = resolveScreenPath(`/accounts/${P}/${A}/settings/rules`, {
      isPortfolioAvailable: (id) => id === P,
      isAccountAvailable: (portfolioId, accountId) => portfolioId === P && accountId === P2,
    });
    expect(resolved.path).toBe(`/accounts/${P}`);
    expect(resolved.route).toEqual({ key: 'portfolio', portfolioId: P });
    expect(resolved.message).toBe(ROUTE_MESSAGES.accountNotFound);
    expect(resolved.replace).toBe(true);
  });

  test('невалидный UUID счёта ведёт на /accounts/{portfolioId}', () => {
    const resolved = resolveScreenPath(`/accounts/${P}/bad/settings/rules`, {
      isPortfolioAvailable: () => true,
    });
    expect(resolved.path).toBe(`/accounts/${P}`);
    expect(resolved.message).toBe(ROUTE_MESSAGES.accountNotFound);
  });

  test('невалидная сущность важнее последующих сегментов', () => {
    expect(resolveScreenPath('/accounts/bad/whatever/rules/more').path).toBe('/accounts');
    expect(resolveScreenPath(`/accounts/${P}/bad/settings/rules/more`).path).toBe(`/accounts/${P}`);
  });

  test('неизвестный или недоступный раздел настроек счёта ведёт на базовые настройки', () => {
    const availability: RouteAvailability = {
      isPortfolioAvailable: () => true,
      isAccountAvailable: () => true,
      isAccountSettingsAvailable: () => true,
    };
    const unknown = resolveScreenPath(`/accounts/${P}/${A}/settings/foo`, availability);
    expect(unknown.path).toBe(`/accounts/${P}/${A}/settings`);
    expect(unknown.route).toEqual({ key: 'accountSettings', portfolioId: P, accountId: A });
    expect(unknown.message).toBe(ROUTE_MESSAGES.sectionNotFound);

    const unavailable = resolveScreenPath(`/accounts/${P}/${A}/settings/rules`, {
      ...availability,
      isAccountSectionAvailable: () => false,
    });
    expect(unavailable.path).toBe(`/accounts/${P}/${A}/settings`);
    expect(unavailable.message).toBe(ROUTE_MESSAGES.sectionUnavailable);
  });

  test('недоступные настройки счёта ведут на обзор счёта', () => {
    const resolved = resolveScreenPath(`/accounts/${P}/${A}/settings/rules`, {
      isPortfolioAvailable: () => true,
      isAccountAvailable: () => true,
      isAccountSettingsAvailable: () => false,
    });
    expect(resolved.path).toBe(`/accounts/${P}/${A}`);
    expect(resolved.route).toEqual({ key: 'account', portfolioId: P, accountId: A });
    expect(resolved.message).toBe(ROUTE_MESSAGES.sectionUnavailable);
  });

  test('неизвестный раздел настроек приложения и отчёт — специальные строки', () => {
    const settings = resolveScreenPath('/settings/foo', { isAdmin: true });
    expect(settings.path).toBe('/settings');
    expect(settings.message).toBe(ROUTE_MESSAGES.sectionNotFound);

    const report = resolveScreenPath('/reports/foo');
    expect(report.path).toBe('/reports');
    expect(report.message).toBe(ROUTE_MESSAGES.reportNotFound);
  });

  test('/settings/admin без прав ведёт на /settings, администратор открывает раздел', () => {
    const denied = resolveScreenPath('/settings/admin', { isAdmin: false });
    expect(denied.path).toBe('/settings');
    expect(denied.message).toBe(ROUTE_MESSAGES.sectionUnavailable);

    const allowed = resolveScreenPath('/settings/admin', { isAdmin: true });
    expect(allowed.path).toBe('/admin');
    expect(allowed.replace).toBe(true);
    for (const path of ['/admin', '/admin/settings', '/admin/journal']) {
      expect(resolveScreenPath(path, { isAdmin: true }).path).toBe(path);
      expect(resolveScreenPath(path, { isAdmin: false }).path).toBe('/');
    }
  });

  test('недоступный раздел настроек приложения и отчёт ведут на корневые экраны', () => {
    const section = resolveScreenPath('/settings/security', {
      isAdmin: true,
      isSettingsSectionAvailable: (key) => key !== 'security',
    });
    expect(section.path).toBe('/settings');
    expect(section.message).toBe(ROUTE_MESSAGES.sectionUnavailable);

    const report = resolveScreenPath('/reports/plan', {
      isReportAvailable: (key) => key !== 'plan',
    });
    expect(report.path).toBe('/reports');
    expect(report.message).toBe(ROUTE_MESSAGES.reportNotFound);
  });

  test('общее правило no-match ведёт к ближайшему доступному предку в базовом виде', () => {
    expect(resolveScreenPath('/foo').path).toBe('/');
    expect(resolveScreenPath('/foo').message).toBe(ROUTE_MESSAGES.screenNotFound);

    const operations = resolveScreenPath('/operations/foo');
    expect(operations.path).toBe('/operations');
    expect(operations.message).toBe(ROUTE_MESSAGES.screenNotFound);

    const settings = resolveScreenPath('/settings/account/foo', { isAdmin: true });
    expect(settings.path).toBe('/settings/account');
    expect(settings.route).toEqual({ key: 'settingsSection', section: 'account' });
    expect(settings.message).toBe(ROUTE_MESSAGES.screenNotFound);

    const account = resolveScreenPath(`/accounts/${P}/${A}/foo`, {
      isPortfolioAvailable: () => true,
      isAccountAvailable: () => true,
    });
    expect(account.path).toBe(`/accounts/${P}/${A}`);
    expect(account.route).toEqual({ key: 'account', portfolioId: P, accountId: A });
    expect(account.message).toBe(ROUTE_MESSAGES.screenNotFound);

    const summary = resolveScreenPath('/reports/summary/foo');
    expect(summary.path).toBe('/reports');
    expect(summary.message).toBe(ROUTE_MESSAGES.screenNotFound);

    const plan = resolveScreenPath('/reports/plan/foo');
    expect(plan.path).toBe('/reports/plan');
    expect(plan.message).toBe(ROUTE_MESSAGES.screenNotFound);

    const section = resolveScreenPath(`/accounts/${P}/${A}/settings/rules/foo`, {
      isPortfolioAvailable: () => true,
      isAccountAvailable: () => true,
      isAccountSettingsAvailable: () => true,
      isAccountSectionAvailable: () => true,
    });
    expect(section.path).toBe(`/accounts/${P}/${A}/settings/rules`);
    expect(section.message).toBe(ROUTE_MESSAGES.screenNotFound);

    const main = resolveScreenPath(`/accounts/${P}/${A}/settings/main/foo`, {
      isPortfolioAvailable: () => true,
      isAccountAvailable: () => true,
      isAccountSettingsAvailable: () => true,
    });
    expect(main.path).toBe(`/accounts/${P}/${A}/settings`);
    expect(main.message).toBe(ROUTE_MESSAGES.screenNotFound);
  });
});
