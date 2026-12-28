import { describe, expect, test } from 'vitest';
import { accountsRu } from '../accounts-ru';
import { navRu } from '../navigation.ru';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import {
  authHeldUrlReplacement,
  buildScreenPathModel,
  classifyAuthReturnTarget,
  isHistoryTraversalCause,
  resolveAppUrl,
  scheduleTransitionMessages,
  shouldEnableLaunchAfterAuthentication,
  transitionRouteMessages,
} from './app-router';
import { ROUTE_MESSAGES, type RouteMessage } from './screen-route';

const PORTFOLIO = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const PORTFOLIO_B = '33333333-3333-4333-8333-333333333333';

describe('resolveAppUrl', () => {
  test('переносит старую ссылку счёта и сохраняет hash', () => {
    const resolved = resolveAppUrl(
      `/?portfolio=${PORTFOLIO}&account=${ACCOUNT}&tab=settings&section=rules#invite=abc`,
    );
    expect(resolved.url).toBe(`/accounts/${PORTFOLIO}/${ACCOUNT}/settings/rules#invite=abc`);
    expect(resolved.route).toEqual({
      key: 'accountSection',
      portfolioId: PORTFOLIO,
      accountId: ACCOUNT,
      section: 'rules',
    });
    expect(resolved.replace).toBe(true);
  });

  test('приоритет operation важнее account и сохраняет Telegram hash без перекодирования', () => {
    const hash = '#invite=abc&tgWebAppData=a%2Bb&tgWebAppVersion=1';
    const resolved = resolveAppUrl(
      `/?portfolio=${PORTFOLIO}&operation=${ACCOUNT}&account=${PORTFOLIO}#invite=abc&tgWebAppData=a%2Bb&tgWebAppVersion=1`,
    );
    expect(resolved.url).toBe(`/operations?operation=${ACCOUNT}&portfolio=${PORTFOLIO}${hash}`);
    expect(resolved.route.key).toBe('operations');
  });

  test('канонизирует query, удаляет неизвестные параметры и сообщает о редиректе', () => {
    const resolved = resolveAppUrl(
      `/calendar?foo=1&portfolio=${PORTFOLIO_B.toUpperCase()}&portfolio=${PORTFOLIO}&portfolio=${PORTFOLIO}`,
      { queryAvailability: { activePortfolios: [PORTFOLIO, PORTFOLIO_B] } },
    );
    expect(resolved.url).toBe(`/calendar?portfolio=${PORTFOLIO}&portfolio=${PORTFOLIO_B}`);
    expect(resolved.messages).toContain(ROUTE_MESSAGES.portfolioSelectionChanged);
    expect(resolved.replace).toBe(true);
  });

  test('специальные редиректы важнее no-match', () => {
    expect(resolveAppUrl('/settings/foo')).toMatchObject({
      url: '/settings',
      message: ROUTE_MESSAGES.sectionNotFound,
      replace: true,
    });
    expect(resolveAppUrl('/settings/admin', { availability: { isAdmin: false } })).toMatchObject({
      url: '/settings',
      message: ROUTE_MESSAGES.sectionUnavailable,
    });
    expect(resolveAppUrl('/reports/foo')).toMatchObject({
      url: '/reports',
      message: ROUTE_MESSAGES.reportNotFound,
    });
    expect(resolveAppUrl('/operations/foo?portfolio=' + PORTFOLIO + '#fragment')).toMatchObject({
      url: `/operations?portfolio=${PORTFOLIO}#fragment`,
      message: ROUTE_MESSAGES.screenNotFound,
    });
  });

  test('launch на корне ждёт применения стартового раздела', () => {
    const pending = resolveAppUrl('/?launch=1');
    expect(pending.url).toBe('/?launch=1');
    expect(pending.pendingLaunch).toBe(true);
    expect(pending.launched).toBe(false);

    const applied = resolveAppUrl('/?launch=1', {
      applyStart: true,
      start: 'forecast',
      startAvailability: { calendar: true },
    });
    expect(applied.url).toBe('/calendar');
    expect(applied.launched).toBe(true);
    expect(applied.replace).toBe(true);
    expect(applied.pendingLaunch).toBe(false);

    const blocked = resolveAppUrl(`/?launch=1&scope=${PORTFOLIO}`);
    expect(blocked.url).toBe(`/?scope=${PORTFOLIO}`);
    expect(blocked.launched).toBe(false);
    expect(blocked.pendingLaunch).toBe(false);

    const withInvite = resolveAppUrl('/?launch=1#invite=abc');
    expect(withInvite.url).toBe('/#invite=abc');
    expect(withInvite.pendingLaunch).toBe(false);

    expect(resolveAppUrl('/?launch=0')).toMatchObject({ url: '/', pendingLaunch: false, replace: true });
    expect(resolveAppUrl('/operations?launch=1')).toMatchObject({
      url: '/operations',
      pendingLaunch: false,
      replace: true,
    });
  });

  test('launch вне корня сбрасывается и после входа не открывает стартовый раздел', () => {
    expect(resolveAppUrl('/foo?launch=1', { applyStart: true, start: 'accounts' })).toMatchObject({
      url: '/',
      launched: false,
      pendingLaunch: false,
      replace: true,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveAppUrl('/foo/bar?launch=1')).toMatchObject({
      url: '/',
      launched: false,
      pendingLaunch: false,
      messages: [ROUTE_MESSAGES.screenNotFound],
    });
    expect(resolveAppUrl('/?launch=1&unknown=1', { applyStart: true, start: 'accounts' }).url).toBe('/accounts');
  });

  test('сообщения маршрута очищаются обычным переходом и сохраняются канонизацией', () => {
    const direct = resolveAppUrl('/unknown-root');
    expect(direct).toMatchObject({ url: '/', messages: [ROUTE_MESSAGES.screenNotFound], replace: true });
    const operations = resolveAppUrl('/operations');
    expect(operations.messages).toEqual([]);
    expect(transitionRouteMessages(operations.messages, direct.messages, false)).toEqual([]);
    expect(transitionRouteMessages([], direct.messages, true)).toEqual(direct.messages);
    expect(transitionRouteMessages(direct.messages, operations.messages, false)).toEqual(direct.messages);
  });

  test('канонизация сохраняет сообщения даже если ref сбрасывается до вызова updater', () => {
    const canonicalizingRef = { current: true };
    let pending: ((previous: readonly RouteMessage[]) => readonly RouteMessage[]) | undefined;
    scheduleTransitionMessages(
      (update) => {
        pending = update;
      },
      [],
      canonicalizingRef,
    );
    canonicalizingRef.current = false;
    expect(pending?.([ROUTE_MESSAGES.linkExpired])).toEqual([ROUTE_MESSAGES.linkExpired]);

    canonicalizingRef.current = false;
    scheduleTransitionMessages(
      (update) => {
        pending = update;
      },
      [],
      canonicalizingRef,
    );
    expect(pending?.([ROUTE_MESSAGES.linkExpired])).toEqual([]);
  });

  test('стартовый раздел применяется после входа и launch, но не при восстановлении сессии', () => {
    expect(
      shouldEnableLaunchAfterAuthentication({ authRequired: false, pendingLaunch: false, rootEntry: true }),
    ).toBe(false);
    expect(
      shouldEnableLaunchAfterAuthentication({ authRequired: true, pendingLaunch: false, rootEntry: true }),
    ).toBe(true);
    expect(
      shouldEnableLaunchAfterAuthentication({ authRequired: false, pendingLaunch: true, rootEntry: false }),
    ).toBe(true);
    expect(
      shouldEnableLaunchAfterAuthentication({ authRequired: true, pendingLaunch: false, rootEntry: false }),
    ).toBe(false);
  });

  test('неканонический URL удерживается до входа и канонизируется после него', () => {
    const raw = `/accounts/${PORTFOLIO}/${ACCOUNT}/settings/rules/?unknown=1#fragment`;
    const resolved = resolveAppUrl(raw);
    expect(resolved.url).toBe(`/accounts/${PORTFOLIO}/${ACCOUNT}/settings/rules#fragment`);
    expect(authHeldUrlReplacement(raw, resolved.url, true)).toBeNull();
    expect(authHeldUrlReplacement(raw, resolved.url, false)).toBe(resolved.url);
  });

  test('стартовый раздел учитывает доступность и неизвестное значение', () => {
    expect(
      resolveAppUrl('/?launch=1', {
        applyStart: true,
        start: 'analytics',
        startAvailability: { reports: false },
      }).url,
    ).toBe('/');
    expect(resolveAppUrl('/?launch=1', { applyStart: true, start: 'unknown' }).url).toBe('/');
  });
});

describe('classifyAuthReturnTarget', () => {
  test('историческим переходом считаются только popstate, подтверждение и fallback', () => {
    expect(isHistoryTraversalCause('popstate')).toBe(true);
    expect(isHistoryTraversalCause('confirm')).toBe(true);
    expect(isHistoryTraversalCause('fallback')).toBe(true);
    expect(isHistoryTraversalCause('push')).toBe(false);
    expect(isHistoryTraversalCause('replace')).toBe(false);
    expect(isHistoryTraversalCause('initial')).toBe(false);
  });
  test('корень — не цель возврата, launch — отдельный признак', () => {
    expect(classifyAuthReturnTarget('/')).toEqual({ returnTarget: null, launch: false });
    expect(classifyAuthReturnTarget('/?launch=1')).toEqual({ returnTarget: null, launch: true });
  });

  test('сохраняет внутренний путь с query и hash, включая приглашение', () => {
    expect(classifyAuthReturnTarget(`/accounts/${PORTFOLIO}/${ACCOUNT}?x=1#invite=abc`)).toEqual({
      returnTarget: `/accounts/${PORTFOLIO}/${ACCOUNT}?x=1#invite=abc`,
      launch: false,
    });
    expect(classifyAuthReturnTarget('/#invite=abc')).toEqual({
      returnTarget: '/#invite=abc',
      launch: false,
    });
  });

  test('отклоняет внешние адреса и управляющие символы', () => {
    expect(classifyAuthReturnTarget('https://evil.test/accounts')).toEqual({
      returnTarget: null,
      launch: false,
    });
    expect(classifyAuthReturnTarget('//evil.test/')).toEqual({ returnTarget: null, launch: false });
    expect(classifyAuthReturnTarget('/ok\n')).toEqual({ returnTarget: null, launch: false });
  });
});

describe('buildScreenPathModel', () => {
  test('главная показывает бренд как текущий пункт пути, с scope бренд остаётся ссылкой на /', () => {
    const home = buildScreenPathModel(resolveAppUrl('/'));
    expect(home.brand).toEqual({ label: 'MintyFlow', href: '/', current: true });
    expect(home.nodes).toEqual([]);

    const scoped = buildScreenPathModel(resolveAppUrl(`/?scope=${PORTFOLIO}`));
    expect(scoped.brand).toEqual({ label: 'MintyFlow', href: '/', current: true });
    expect(scoped.nodes).toEqual([]);
  });

  test('путь счёта использует подписи данных и не показывает UUID до загрузки имён', () => {
    const resolution = resolveAppUrl(`/accounts/${PORTFOLIO}/${ACCOUNT}`);
    const withoutLabels = buildScreenPathModel(resolution);
    expect(withoutLabels.nodes.map((node) => node.label)).toEqual([
      ru.portfoliosSection,
      settingsRu.journalUi.metadataLabels.portfolioId,
      settingsRu.journalUi.metadataLabels.accountId,
    ]);
    expect(withoutLabels.nodes.some((node) => node.label.includes(PORTFOLIO))).toBe(false);
    expect(withoutLabels.nodes.map((node) => node.href)).toEqual([
      '/accounts',
      `/accounts/${PORTFOLIO}`,
      `/accounts/${PORTFOLIO}/${ACCOUNT}`,
    ]);
    expect(withoutLabels.nodes.at(-1)?.current).toBe(true);

    const withLabels = buildScreenPathModel(resolution, {
      portfolios: { [PORTFOLIO]: 'Личный' },
      accounts: { [ACCOUNT]: 'Кредитка' },
    });
    expect(withLabels.nodes.map((node) => node.label)).toEqual([ru.portfoliosSection, 'Личный', 'Кредитка']);
  });

  test('потомок отчёта сохраняет выборку portfolio в ссылке предка «Отчёты»', () => {
    const resolution = resolveAppUrl(`/reports/plan?portfolio=${PORTFOLIO_B}&portfolio=${PORTFOLIO}`);
    const path = buildScreenPathModel(resolution);
    expect(path.nodes.map((node) => node.label)).toEqual([navRu.reports, ru.reports.plan]);
    expect(path.nodes[0]).toMatchObject({
      href: `/reports?portfolio=${PORTFOLIO}&portfolio=${PORTFOLIO_B}`,
      current: false,
    });
    expect(path.nodes[1]?.current).toBe(true);
  });

  test('подписи разделов настроек берутся из словарей', () => {
    expect(buildScreenPathModel(resolveAppUrl('/settings/account')).nodes.map((node) => node.label)).toEqual([
      ru.settingsTitle,
      settingsRu.account,
    ]);
    const dataPath = buildScreenPathModel(resolveAppUrl('/settings/data'));
    expect(dataPath.nodes.map((node) => node.label)).toEqual([ru.settingsTitle, settingsRu.dataArchive.title]);
    expect(dataPath.nodes.at(-1)).toMatchObject({ href: '/settings/data', current: true });
    expect(
      buildScreenPathModel(resolveAppUrl(`/accounts/${PORTFOLIO}/${ACCOUNT}/settings/rules`)).nodes.map(
        (node) => node.label,
      ),
    ).toEqual([
      ru.portfoliosSection,
      settingsRu.journalUi.metadataLabels.portfolioId,
      settingsRu.journalUi.metadataLabels.accountId,
      accountsRu.accountPage.settings,
      accountsRu.rules,
    ]);
    const custom = buildScreenPathModel(resolveAppUrl(`/accounts/${PORTFOLIO}/${ACCOUNT}/settings/rules`), {
      portfolios: { [PORTFOLIO]: 'Семья' },
      accounts: { [ACCOUNT]: 'Карта' },
      accountSections: { rules: 'Свои правила' },
    });
    expect(custom.nodes.at(-1)?.label).toBe('Свои правила');
  });
});
