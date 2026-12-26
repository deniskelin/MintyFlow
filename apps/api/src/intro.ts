import { ConflictException } from '@nestjs/common';
import { introSchema, introStep, type Intro, type IntroInput } from '@mintyflow/contracts';
import type { Prisma } from './generated/prisma/client.js';
import { accessible, writable } from './portfolio-access.js';
import type { WritePortfolioRequest } from './portfolio-request.js';

type Tx = Prisma.TransactionClient;

export function readIntro(raw: unknown, portfolios: { id: string }[]) {
  const parsed = introSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const state = parsed.data;
  if (state.portfolioId && !portfolios.some((p) => p.id === state.portfolioId))
    return {
      revision: state.revision,
      status: 'skipped',
      goals: [],
      links: {},
      completed: [],
      hidden: state.hidden,
      family: false,
      ...(state.tour ? { tour: state.tour } : {}),
    };
  return state;
}

// Блокировка пользователя сериализует запросы разных устройств, включая создание первого портфеля.
async function current(tx: Tx, userId: string, revision?: number) {
  const [row] = await tx.$queryRaw<
    { intro: unknown }[]
  >`SELECT intro FROM "User" WHERE id=${userId}::uuid FOR UPDATE`;
  const state: Intro = introSchema.safeParse(row?.intro).data ?? {
    revision: 0,
    status: 'active',
    completed: [],
    goals: [],
    links: {},
    hidden: false,
    family: false,
  };
  if (revision !== undefined && state.revision !== revision) throw new ConflictException();
  return state;
}

async function save(tx: Tx, userId: string, state: Intro) {
  state.revision++;
  await tx.user.update({ where: { id: userId }, data: { intro: state, onboarded: true } });
}

// Запись шага и самого счёта или серии откатываются вместе при устаревшей версии.
export async function linkIntro(
  ctx: WritePortfolioRequest,
  revision: number,
  step: 'account' | 'loan' | 'income' | 'expense',
  id: string,
) {
  const state = await current(ctx.tx, ctx.userId, revision);
  if (
    !['active', 'later'].includes(state.status) ||
    state.portfolioId !== ctx.portfolioId ||
    introStep(state) !== step
  )
    throw new ConflictException();
  state.status = 'active';
  state.links[step] = id;
  state.completed.push(step);
  await save(ctx.tx, ctx.userId, state);
}

function canContinue(tx: Tx, userId: string, id: string) {
  return tx.portfolio.findFirst({
    where: {
      id,
      archived: false,
      purgeAt: null,
      OR: [{ ownerId: userId }, { members: { some: { userId, role: 'MANAGER' } } }],
    },
    select: { id: true },
  });
}

export async function updateIntro(
  tx: Tx,
  userId: string,
  input: IntroInput | undefined,
  create: (name: string) => Promise<{ id: string }>,
) {
  // Эти действия не меняют ревизию и прогресс самостоятельной настройки.
  if (input?.action === 'welcome') {
    await tx.membership.updateMany({
      where: { userId, portfolioId: input.id },
      data: { welcomePending: false },
    });
    return;
  }
  if (input?.action === 'hint') {
    await tx.user.updateMany({
      where: { id: userId, NOT: { seenHints: { has: input.hint } } },
      data: { seenHints: { push: input.hint } },
    });
    return;
  }
  if (input?.action === 'hints') {
    const row = await tx.user.findUnique({ where: { id: userId }, select: { seenHints: true } });
    const seen = row?.seenHints ?? [];
    const next = input.enabled
      ? seen.filter((hint) => hint !== 'disabled')
      : seen.includes('disabled')
        ? seen
        : [...seen, 'disabled'];
    await tx.user.update({ where: { id: userId }, data: { seenHints: next } });
    return;
  }
  if (input?.action === 'hints-reset') {
    const row = await tx.user.findUnique({ where: { id: userId }, select: { seenHints: true } });
    const next = (row?.seenHints ?? []).filter((hint) => hint === 'disabled');
    await tx.user.update({ where: { id: userId }, data: { seenHints: next } });
    return;
  }
  if (input?.action === 'tour') {
    const row = await tx.user.findUnique({ where: { id: userId }, select: { intro: true, onboarded: true } });
    const parsed = introSchema.safeParse(row?.intro);
    const state: Intro = parsed.success
      ? parsed.data
      : {
          revision: 0,
          status: row?.onboarded ? 'skipped' : 'active',
          goals: [],
          completed: [],
          links: {},
          hidden: false,
          family: false,
        };
    state.tour = input.status;
    state.revision++;
    await tx.user.update({ where: { id: userId }, data: { intro: state } });
    return;
  }
  if (input?.action === 'portfolio' && input.id) await writable(tx, input.id, userId);
  const state = await current(tx, userId, input?.revision);
  const step = introStep(state);
  if (!input || input.action === 'skip' || input.action === 'later') {
    if (!input && state.status === 'skipped') return;
    if (
      input?.action !== 'later' &&
      !state.portfolioId &&
      !(await tx.portfolio.findFirst({ where: accessible(userId), select: { id: true } }))
    ) {
      state.portfolioId = (await create('Личный')).id;
    }
    state.status = input?.action === 'later' ? 'later' : 'skipped';
  } else if (input.action === 'start') {
    if (state.portfolioId && !(await canContinue(tx, userId, state.portfolioId))) {
      delete state.portfolioId;
      state.links = {};
    }
    state.status = 'active';
    state.completed = [];
  } else if (input.action === 'hide') {
    state.hidden = true;
  } else {
    if (!['active', 'later'].includes(state.status) || !step) throw new ConflictException();
    state.status = 'active';
    if (input.action === 'goals' && step === 'goals') {
      state.goals = [...new Set(input.goals)];
      if (!state.goals.includes('family') && !state.portfolioId) {
        const existing = await tx.portfolio.findFirst({
          where: {
            archived: false,
            purgeAt: null,
            OR: [{ ownerId: userId }, { members: { some: { userId, role: 'MANAGER' } } }],
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        state.portfolioId = existing?.id ?? (await create('Личный')).id;
        state.family = false;
        state.links = {};
      }
    } else if (input.action === 'portfolio' && step === 'portfolio') {
      const id = input.id ?? (await create(input.family ? 'Семья' : 'Личный')).id;
      if (id !== state.portfolioId) state.links = {};
      state.portfolioId = id;
      state.family = input.family;
    } else {
      if (!state.portfolioId || !(await canContinue(tx, userId, state.portfolioId))) throw new ConflictException();
      if (input.action === 'finish' && step === 'forecast') state.status = 'finished';
      else if (input.action !== 'next' || !['account', 'income', 'expense', 'loan'].includes(step))
        throw new ConflictException();
    }
    state.completed.push(step);
  }
  await save(tx, userId, state);
}
