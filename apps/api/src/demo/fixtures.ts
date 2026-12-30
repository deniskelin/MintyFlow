import { AccountBase, type Prisma } from '../generated/prisma/client.js';

const categories = [
  'Зарплата',
  'Другие доходы',
  'Продукты',
  'Жильё',
  'Транспорт',
  'Здоровье',
  'Досуг',
  'Другие расходы',
];

function shiftDay(date: string, days: number) {
  const value = new Date(date + 'T00:00:00.000Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function shiftMonth(date: string, months: number) {
  const value = new Date(date + 'T00:00:00.000Z');
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const last = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, last));
  return value.toISOString().slice(0, 10);
}

async function createPortfolio(
  tx: Prisma.TransactionClient,
  userId: string,
  name: string,
  anchor: string,
  archived = false,
) {
  return tx.portfolio.create({
    data: {
      ownerId: userId,
      name,
      color: 'palette:popular:green',
      minimum: 0n,
      archived,
      calendarVersion: 0,
      types: { create: Object.values(AccountBase).map((base) => ({ base })) },
      categories: { create: categories.map((item) => ({ name: item, normalized: item.toLowerCase() })) },
    },
    select: {
      id: true,
      types: { select: { id: true, base: true } },
      categories: { select: { id: true, name: true } },
    },
  });
}

async function account(
  tx: Prisma.TransactionClient,
  portfolio: { id: string; types: { id: string; base: AccountBase }[] },
  base: AccountBase,
  name: string,
  opening: string,
  balance: bigint,
  limit = 0n,
) {
  const type = portfolio.types.find((item) => item.base === base);
  if (!type) throw new Error('account type missing');
  const created = await tx.account.create({
    data: {
      typeId: type.id,
      name,
      opening,
      balance,
      limit,
      rules: { create: { since: opening } },
    },
    select: { id: true },
  });
  return created.id;
}

async function operation(
  tx: Prisma.TransactionClient,
  data: {
    portfolioId: string;
    authorId: string;
    kind: 'INCOME' | 'EXPENSE';
    date: string;
    amount: bigint;
    name: string;
    accountId: string;
    categoryId?: string | undefined;
    done: boolean;
    comment?: string;
  },
) {
  await tx.operation.create({
    data: {
      portfolioId: data.portfolioId,
      authorId: data.authorId,
      kind: data.kind,
      planned: data.date,
      due: data.date,
      amount: data.amount,
      name: data.name,
      comment: data.comment ?? '',
      accountId: data.accountId,
      categoryId: data.categoryId ?? null,
      closed: data.done,
      tags: [],
      ...(data.done
        ? {
            payments: {
              create: {
                accountId: data.accountId,
                amount: data.amount,
                date: data.date,
                authorId: data.authorId,
              },
            },
          }
        : {}),
    },
  });
}

function categoryId(portfolio: { categories: { id: string; name: string }[] }, name: string) {
  return portfolio.categories.find((item) => item.name === name)?.id;
}

async function buildFamily(tx: Prisma.TransactionClient, userId: string, anchor: string, labelPrefix = '') {
  const opening = shiftMonth(anchor, -6);
  const family = await createPortfolio(tx, userId, labelPrefix + 'Семья', anchor);
  const debit = await account(tx, family, 'DEBIT', 'Семейный счёт', opening, 45_000_000n);
  const savings = await account(tx, family, 'SAVINGS', 'Накопительный счёт', opening, 60_000_000n);
  const credit = await account(tx, family, 'CREDIT', 'Кредитная карта', opening, 0n, 30_000_000n);
  const salary = categoryId(family, 'Зарплата');
  const products = categoryId(family, 'Продукты');
  const transport = categoryId(family, 'Транспорт');
  const housing = categoryId(family, 'Жильё');

  for (let month = -5; month <= -1; month += 1) {
    const base = shiftMonth(anchor, month);
    await operation(tx, {
      portfolioId: family.id,
      authorId: userId,
      kind: 'INCOME',
      date: shiftDay(base, 4),
      amount: 12_000_000n,
      name: 'Зарплата Анны',
      accountId: debit,
      categoryId: salary,
      done: true,
    });
    await operation(tx, {
      portfolioId: family.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(base, 6),
      amount: 2_500_000n,
      name: 'Продукты',
      accountId: debit,
      categoryId: products,
      done: true,
    });
    await operation(tx, {
      portfolioId: family.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(base, 9),
      amount: 4_500_000n,
      name: 'Аренда',
      accountId: debit,
      categoryId: housing,
      done: true,
    });
    await operation(tx, {
      portfolioId: family.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(base, 12),
      amount: 800_000n,
      name: 'Транспорт',
      accountId: debit,
      categoryId: transport,
      done: true,
    });
  }
  await operation(tx, {
    portfolioId: family.id,
    authorId: userId,
    kind: 'EXPENSE',
    date: shiftDay(anchor, -8),
    amount: 1_200_000n,
    name: 'Покупка на карту',
    accountId: credit,
    categoryId: products,
    done: true,
  });
  await operation(tx, {
    portfolioId: family.id,
    authorId: userId,
    kind: 'INCOME',
    date: shiftDay(anchor, 3),
    amount: 12_000_000n,
    name: 'Зарплата Анны',
    accountId: debit,
    categoryId: salary,
    done: false,
  });
  await operation(tx, {
    portfolioId: family.id,
    authorId: userId,
    kind: 'EXPENSE',
    date: shiftDay(anchor, 5),
    amount: 2_800_000n,
    name: 'Продукты',
    accountId: debit,
    categoryId: products,
    done: false,
  });
  await operation(tx, {
    portfolioId: family.id,
    authorId: userId,
    kind: 'EXPENSE',
    date: shiftDay(anchor, 8),
    amount: 4_500_000n,
    name: 'Аренда',
    accountId: debit,
    categoryId: housing,
    done: false,
  });
  await operation(tx, {
    portfolioId: family.id,
    authorId: userId,
    kind: 'EXPENSE',
    date: shiftDay(anchor, 12),
    amount: 1_200_000n,
    name: 'Покупка на карту',
    accountId: credit,
    categoryId: products,
    done: false,
  });

  const month = anchor.slice(0, 7);
  if (products) {
    await tx.budgetEnvelope.create({
      data: { portfolioId: family.id, categoryId: products, month, amount: 6_000_000n },
    });
  }
  if (transport) {
    await tx.budgetEnvelope.create({
      data: { portfolioId: family.id, categoryId: transport, month, amount: 1_500_000n },
    });
  }
  await tx.planGoal.create({
    data: {
      portfolioId: family.id,
      name: 'Отпуск',
      targetAmount: 30_000_000n,
      targetDate: shiftMonth(anchor, 6),
      contributions: [],
      accounts: { create: [{ accountId: savings }] },
    },
  });
  await tx.planScenario.create({
    data: { portfolioId: family.id, authorId: userId, name: 'Отпуск летом', changes: [] },
  });
  return family;
}

export async function buildDemoFixture(
  tx: Prisma.TransactionClient,
  userId: string,
  fixture: string,
  anchor: string,
) {
  if (fixture === 'empty') return;
  if (fixture === 'deficit') {
    const opening = shiftMonth(anchor, -1);
    const portfolio = await createPortfolio(tx, userId, 'Дефицит', anchor);
    const debit = await account(tx, portfolio, 'DEBIT', 'Основной счёт', opening, 4_000_000n);
    const salary = categoryId(portfolio, 'Зарплата');
    const housing = categoryId(portfolio, 'Жильё');
    const products = categoryId(portfolio, 'Продукты');
    await operation(tx, {
      portfolioId: portfolio.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(anchor, 2),
      amount: 3_500_000n,
      name: 'Аренда',
      accountId: debit,
      categoryId: housing,
      done: false,
    });
    await operation(tx, {
      portfolioId: portfolio.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(anchor, 5),
      amount: 2_000_000n,
      name: 'Продукты',
      accountId: debit,
      categoryId: products,
      done: false,
    });
    await operation(tx, {
      portfolioId: portfolio.id,
      authorId: userId,
      kind: 'INCOME',
      date: shiftDay(anchor, 10),
      amount: 5_000_000n,
      name: 'Зарплата',
      accountId: debit,
      categoryId: salary,
      done: false,
    });
    return;
  }
  if (fixture === 'credit') {
    const opening = shiftMonth(anchor, -2);
    const portfolio = await createPortfolio(tx, userId, 'Кредиты', anchor);
    const debit = await account(tx, portfolio, 'DEBIT', 'Зарплатная карта', opening, 15_000_000n);
    const credit = await account(tx, portfolio, 'CREDIT', 'Кредитная карта', opening, 0n, 20_000_000n);
    const products = categoryId(portfolio, 'Продукты');
    await operation(tx, {
      portfolioId: portfolio.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(anchor, -5),
      amount: 3_000_000n,
      name: 'Покупка в кредит',
      accountId: credit,
      categoryId: products,
      done: true,
    });
    await operation(tx, {
      portfolioId: portfolio.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(anchor, 4),
      amount: 2_000_000n,
      name: 'Платёж по кредиту',
      accountId: debit,
      categoryId: products,
      done: false,
    });
    return;
  }
  if (fixture === 'large') {
    for (let index = 0; index < 3; index += 1) {
      await buildFamily(tx, userId, anchor, `Портфель ${index + 1}: `);
    }
    const archived = await createPortfolio(tx, userId, 'Старый проект', anchor, true);
    const opening = shiftMonth(anchor, -12);
    const debit = await account(tx, archived, 'DEBIT', 'Счёт проекта', opening, 5_000_000n);
    await operation(tx, {
      portfolioId: archived.id,
      authorId: userId,
      kind: 'EXPENSE',
      date: shiftDay(anchor, -180),
      amount: 1_000_000n,
      name: 'Покупка',
      accountId: debit,
      done: true,
    });
    return;
  }
  await buildFamily(tx, userId, anchor);
  const personal = await createPortfolio(tx, userId, 'Личный', anchor);
  const opening = shiftMonth(anchor, -3);
  const debit = await account(tx, personal, 'DEBIT', 'Личная карта', opening, 12_000_000n);
  const savings = await account(tx, personal, 'SAVINGS', 'Копилка', opening, 20_000_000n);
  const salary = categoryId(personal, 'Зарплата');
  const products = categoryId(personal, 'Продукты');
  await operation(tx, {
    portfolioId: personal.id,
    authorId: userId,
    kind: 'INCOME',
    date: shiftDay(anchor, -20),
    amount: 7_000_000n,
    name: 'Зарплата',
    accountId: debit,
    categoryId: salary,
    done: true,
  });
  await operation(tx, {
    portfolioId: personal.id,
    authorId: userId,
    kind: 'EXPENSE',
    date: shiftDay(anchor, -15),
    amount: 1_000_000n,
    name: 'Продукты',
    accountId: debit,
    categoryId: products,
    done: true,
  });
  await operation(tx, {
    portfolioId: personal.id,
    authorId: userId,
    kind: 'INCOME',
    date: shiftDay(anchor, 2),
    amount: 7_000_000n,
    name: 'Зарплата',
    accountId: debit,
    categoryId: salary,
    done: false,
  });
  await tx.planGoal.create({
    data: {
      portfolioId: personal.id,
      name: 'Подушка',
      targetAmount: 50_000_000n,
      targetDate: shiftMonth(anchor, 6),
      contributions: [],
      accounts: { create: [{ accountId: savings }] },
    },
  });
  const archived = await createPortfolio(tx, userId, 'Старый проект', anchor, true);
  const oldOpening = shiftMonth(anchor, -12);
  const oldDebit = await account(tx, archived, 'DEBIT', 'Счёт проекта', oldOpening, 5_000_000n);
  await operation(tx, {
    portfolioId: archived.id,
    authorId: userId,
    kind: 'EXPENSE',
    date: shiftDay(anchor, -180),
    amount: 1_000_000n,
    name: 'Покупка',
    accountId: oldDebit,
    done: true,
  });
}
