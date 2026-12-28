import { describe, expect, test } from 'vitest';
import { ROUTE_MESSAGES } from './screen-route';
import { hasLegacyLinkParameters, migrateLegacyLink, type LegacyLinkOptions } from './legacy-links';

const P = 'a1a1a1a1-1111-4111-8111-111111111111';
const P2 = 'b2b2b2b2-2222-4222-8222-222222222222';
const O = 'c3c3c3c3-3333-4333-8333-333333333333';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const available: LegacyLinkOptions = {
  availability: {
    isPortfolioAvailable: (id) => id === P,
    isAccountAvailable: (portfolioId, accountId) => portfolioId === P && accountId === A,
    isAccountSettingsAvailable: () => true,
    isAccountSectionAvailable: () => true,
  },
};

describe('приоритет старых ссылок', () => {
  test('валидный operation важнее account, tab и section и сохраняет portfolio', () => {
    const result = migrateLegacyLink(
      `/?portfolio=${P}&operation=${O}&account=${A}&tab=settings&section=rules#fragment`,
      available,
    );
    expect(result?.url).toBe(`/operations?operation=${O}&portfolio=${P}#fragment`);
    expect(result?.path).toBe('/operations');
    expect(result?.route).toEqual({ key: 'operations' });
    expect(result?.message).toBeNull();
    expect(result?.replace).toBe(true);
    expect(result?.migrated).toBe(true);
  });

  test('operation без portfolio поддерживается', () => {
    const result = migrateLegacyLink(`/?operation=${O}`, available);
    expect(result?.url).toBe(`/operations?operation=${O}`);
    expect(result?.message).toBeNull();
  });

  test('валидный operation с невалидным portfolio удаляет portfolio с сообщением', () => {
    const result = migrateLegacyLink(`/?operation=${O}&portfolio=bad&account=${A}&tab=settings`, available);
    expect(result?.url).toBe(`/operations?operation=${O}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
  });

  test('валидный operation не превращается в старый адрес счёта даже при недоступной операции', () => {
    const result = migrateLegacyLink(`/?operation=${O}&portfolio=${P}&account=${A}&tab=settings`, {
      ...available,
      queryAvailability: { isOperationAvailable: () => false },
    });
    expect(result?.url).toBe(`/operations?portfolio=${P}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.operationNotFound);
  });

  test('невалидный operation удаляется с сообщением, разбор продолжается', () => {
    const portfolioOnly = migrateLegacyLink(`/?operation=bad&portfolio=${P}`, available);
    expect(portfolioOnly?.url).toBe(`/accounts/${P}`);
    expect(portfolioOnly?.message).toBe(ROUTE_MESSAGES.operationNotFound);

    const account = migrateLegacyLink(
      `/?operation=bad&portfolio=${P}&account=${A}&tab=settings&section=rules`,
      available,
    );
    expect(account?.url).toBe(`/accounts/${P}/${A}/settings/rules`);
    expect(account?.message).toBe(ROUTE_MESSAGES.operationNotFound);

    const empty = migrateLegacyLink(`/?operation=&portfolio=${P}`, available);
    expect(empty?.url).toBe(`/accounts/${P}`);
    expect(empty?.message).toBe(ROUTE_MESSAGES.operationNotFound);
  });

  test('без operation валидные portfolio и account открывают счёт', () => {
    const result = migrateLegacyLink(`/?portfolio=${P}&account=${A}`, available);
    expect(result?.url).toBe(`/accounts/${P}/${A}`);
    expect(result?.message).toBeNull();
  });

  test('portfolio без счёта или с пустым account ведёт на /accounts/{portfolioId}', () => {
    const withoutAccount = migrateLegacyLink(`/?portfolio=${P}&tab=settings&section=rules`, available);
    expect(withoutAccount?.url).toBe(`/accounts/${P}`);
    expect(withoutAccount?.message).toBeNull();

    const emptyAccount = migrateLegacyLink(`/?portfolio=${P}&account=`, available);
    expect(emptyAccount?.url).toBe(`/accounts/${P}`);
    expect(emptyAccount?.message).toBeNull();
  });

  test('account без валидного portfolio ведёт на /accounts с сообщением «Счёт не найден»', () => {
    const result = migrateLegacyLink(`/?account=${A}`, available);
    expect(result?.url).toBe('/accounts');
    expect(result?.message).toBe(ROUTE_MESSAGES.accountMissing);

    const invalidPortfolio = migrateLegacyLink(`/?portfolio=not-a-uuid&account=${A}`, available);
    expect(invalidPortfolio?.url).toBe('/accounts');
    expect(invalidPortfolio?.message).toBe(ROUTE_MESSAGES.accountMissing);
  });

  test('валидный portfolio с невалидным account ведёт на /accounts/{portfolioId}', () => {
    const result = migrateLegacyLink(`/?portfolio=${P}&account=not-a-uuid`, available);
    expect(result?.url).toBe(`/accounts/${P}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.accountNotFound);
  });

  test('только старые tab, section или другие параметры удаляются без сообщения', () => {
    const result = migrateLegacyLink('/?tab=overview&section=rules#fragment', available);
    expect(result?.url).toBe('/#fragment');
    expect(result?.path).toBe('/');
    expect(result?.message).toBeNull();
    expect(result?.replace).toBe(true);

    const unknown = migrateLegacyLink('/?foo=bar', available);
    expect(unknown).toBeNull();
  });

  test('разрешённые моделью параметры корня сохраняются при удалении старых', () => {
    const result = migrateLegacyLink(`/?scope=${P}&tab=overview#fragment`, available);
    expect(result?.url).toBe(`/?scope=${P}#fragment`);
    expect(result?.message).toBeNull();
  });

  test('hash сохраняется при миграции', () => {
    const result = migrateLegacyLink(
      `/?portfolio=${P}&account=${A}&tab=settings&section=rules#invite=token`,
      available,
    );
    expect(result?.url).toBe(`/accounts/${P}/${A}/settings/rules#invite=token`);
    expect(result?.hash).toBe('#invite=token');
  });
});

describe('таблица tab и section старого счёта', () => {
  const cases: readonly [string, string][] = [
    [`/?portfolio=${P}&account=${A}`, `/accounts/${P}/${A}`],
    [`/?portfolio=${P}&account=${A}&tab=`, `/accounts/${P}/${A}`],
    [`/?portfolio=${P}&account=${A}&tab=overview`, `/accounts/${P}/${A}`],
    [`/?portfolio=${P}&account=${A}&tab=OVERVIEW&section=rules`, `/accounts/${P}/${A}`],
    [`/?portfolio=${P}&account=${A}&tab=settings`, `/accounts/${P}/${A}/settings`],
    [`/?portfolio=${P}&account=${A}&tab=SETTINGS&section=`, `/accounts/${P}/${A}/settings`],
    [`/?portfolio=${P}&account=${A}&tab=settings&section=main`, `/accounts/${P}/${A}/settings`],
    [`/?portfolio=${P}&account=${A}&tab=settings&section=MAIN`, `/accounts/${P}/${A}/settings`],
    [`/?portfolio=${P}&account=${A}&tab=settings&section=rules`, `/accounts/${P}/${A}/settings/rules`],
    [`/?portfolio=${P}&account=${A}&tab=SETTINGS&section=RULES`, `/accounts/${P}/${A}/settings/rules`],
  ];

  test.each(cases)('%s ведёт на %s', (input, expected) => {
    const result = migrateLegacyLink(input, available);
    expect(result?.url).toBe(expected);
    expect(result?.message).toBeNull();
  });

  test('неизвестный или недоступный раздел ведёт на базовые настройки с сообщением', () => {
    const unknown = migrateLegacyLink(`/?portfolio=${P}&account=${A}&tab=settings&section=unknown`, available);
    expect(unknown?.url).toBe(`/accounts/${P}/${A}/settings`);
    expect(unknown?.message).toBe(ROUTE_MESSAGES.sectionNotFound);

    const unavailable = migrateLegacyLink(`/?portfolio=${P}&account=${A}&tab=settings&section=rules`, {
      ...available,
      availability: {
        ...available.availability,
        isAccountSectionAvailable: (_portfolioId, _accountId, section) => section !== 'rules',
      },
    });
    expect(unavailable?.url).toBe(`/accounts/${P}/${A}/settings`);
    expect(unavailable?.message).toBe(ROUTE_MESSAGES.sectionUnavailable);

    const limited = migrateLegacyLink(`/?portfolio=${P}&account=${A}&tab=settings&section=rules`, {
      ...available,
      knownAccountSections: ['main', 'forecast'],
    });
    expect(limited?.url).toBe(`/accounts/${P}/${A}/settings`);
    expect(limited?.message).toBe(ROUTE_MESSAGES.sectionNotFound);
  });

  test('недоступные настройки счёта ведут на обзор счёта с сообщением', () => {
    const result = migrateLegacyLink(`/?portfolio=${P}&account=${A}&tab=settings&section=rules`, {
      ...available,
      availability: {
        ...available.availability,
        isAccountSettingsAvailable: () => false,
      },
    });
    expect(result?.url).toBe(`/accounts/${P}/${A}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.sectionUnavailable);
  });

  test('неизвестный tab ведёт на обзор с сообщением «Ссылка устарела» и игнорирует section', () => {
    const result = migrateLegacyLink(`/?portfolio=${P}&account=${A}&tab=bogus&section=rules`, available);
    expect(result?.url).toBe(`/accounts/${P}/${A}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.linkExpired);
    expect(result?.messages).toEqual([ROUTE_MESSAGES.linkExpired]);
  });
});

describe('доступность сущностей при миграции', () => {
  test('недоступный портфель ведёт на /accounts с сообщением', () => {
    const result = migrateLegacyLink(`/?portfolio=${P2}`, available);
    expect(result?.url).toBe('/accounts');
    expect(result?.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
  });

  test('недоступный счёт ведёт на /accounts/{portfolioId} с сообщением', () => {
    const result = migrateLegacyLink(`/?portfolio=${P}&account=${P2}`, available);
    expect(result?.url).toBe(`/accounts/${P}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.accountNotFound);
  });

  test('недоступный портфель важнее невалидного счёта', () => {
    const result = migrateLegacyLink(`/?portfolio=${P2}&account=bad`, available);
    expect(result?.url).toBe('/accounts');
    expect(result?.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
  });

  test('недоступный портфель важнее неизвестного tab', () => {
    const result = migrateLegacyLink(`/?portfolio=${P2}&account=${A}&tab=bogus`, available);
    expect(result?.url).toBe('/accounts');
    expect(result?.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
  });

  test('старый query operation и portfolio с недоступным значением выборки фильтруется', () => {
    const result = migrateLegacyLink(`/?operation=${O}&portfolio=${P2}`, {
      queryAvailability: { activePortfolios: [P] },
    });
    expect(result?.url).toBe(`/operations?operation=${O}`);
    expect(result?.message).toBe(ROUTE_MESSAGES.portfolioNotFound);
  });
});

describe('распознавание старых ссылок', () => {
  test('определяет наличие старых параметров только на корне', () => {
    expect(hasLegacyLinkParameters(`/?portfolio=${P}`)).toBe(true);
    expect(hasLegacyLinkParameters('/?tab=overview')).toBe(true);
    expect(hasLegacyLinkParameters('/?operation=bad')).toBe(true);
    expect(hasLegacyLinkParameters('/?scope=bad')).toBe(false);
    expect(hasLegacyLinkParameters(`/settings?portfolio=${P}`)).toBe(false);
    expect(hasLegacyLinkParameters('/')).toBe(false);
  });

  test('не мигрирует новые адреса и возвращает null', () => {
    expect(migrateLegacyLink(`/?scope=${P}`, available)).toBeNull();
    expect(migrateLegacyLink(`/settings?tab=overview`, available)).toBeNull();
    expect(migrateLegacyLink('/operations', available)).toBeNull();
  });
});
