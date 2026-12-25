import { expect, test } from 'vitest';
import {
  confirmNegativeBalance,
  negativeError,
  negativeFailure,
  negativeOutcomeFromStatus,
  negativeWritePayload,
} from './negative-confirmation';
import { PortfolioClientError } from './portfolio-client';
import { ru } from './ru';

const id = '00000000-0000-4000-8000-000000000001';

test('422 negative asks for confirmation and any other 422 stays blocked', () => {
  expect(negativeOutcomeFromStatus(422, { code: 'negative' })).toEqual({
    kind: 'confirmation-required',
    code: 'negative',
    message: ru.negativeWarning,
  });
  expect(negativeOutcomeFromStatus(422, { code: 'blocked' })).toEqual({
    kind: 'blocked',
    code: 'blocked',
    message: ru.negativeBlocked,
  });
  expect(negativeOutcomeFromStatus(422, { code: 'other' })).toEqual({
    kind: 'blocked',
    code: 'blocked',
    message: ru.negativeBlocked,
  });
  expect(negativeOutcomeFromStatus(422, undefined)).toEqual({
    kind: 'blocked',
    code: 'blocked',
    message: ru.negativeBlocked,
  });
});

test('only status 422 maps to a negative balance outcome', () => {
  for (const status of [200, 400, 401, 409, 413, 500])
    expect(negativeOutcomeFromStatus(status, { code: 'negative' })).toBeUndefined();
});

test('retry payload preserves versions and sends allowNegative only after explicit confirmation', () => {
  const challenge = negativeOutcomeFromStatus(422, { code: 'negative' });
  if (!challenge || challenge.kind !== 'confirmation-required') throw new Error('expected challenge');
  const input = {
    amount: '100',
    expectedPaid: '30',
    loanRevision: 4,
    baseRevisions: { [id]: 2 },
  };

  const first = negativeWritePayload(input);
  expect(first).toEqual(input);
  expect('allowNegative' in first).toBe(false);
  expect(negativeWritePayload({ ...input, allowNegative: true })).toEqual(input);

  const retry = negativeWritePayload(input, confirmNegativeBalance(challenge));
  expect(retry).toEqual({ ...input, allowNegative: true });
  expect(input).not.toHaveProperty('allowNegative');
});

test('typed errors and client error kinds map without comparing localized messages', () => {
  const challenge = negativeOutcomeFromStatus(422, { code: 'negative' });
  const blocked = negativeOutcomeFromStatus(422, { code: 'blocked' });
  if (!challenge || !blocked) throw new Error('expected outcomes');

  expect(negativeFailure(negativeError('negative'))).toEqual({
    message: ru.negativeWarning,
    challenge,
  });
  expect(negativeFailure(negativeError('blocked'))).toEqual({ message: ru.negativeBlocked });
  expect(negativeFailure(new PortfolioClientError('negative-warning', ru.negativeWarning, challenge))).toEqual({
    message: ru.negativeWarning,
    challenge,
  });
  expect(negativeFailure(new PortfolioClientError('negative-blocked', ru.negativeBlocked, blocked))).toEqual({
    message: ru.negativeBlocked,
  });
  expect(negativeFailure(new Error(ru.negativeWarning))).toBeUndefined();
});
