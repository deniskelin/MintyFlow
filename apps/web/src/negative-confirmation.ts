import { ru } from './ru';

export type NegativeConfirmationChallenge = {
  readonly kind: 'confirmation-required';
  readonly code: 'negative';
  readonly message: string;
};

export type NegativeBlocked = {
  readonly kind: 'blocked';
  readonly code: 'blocked';
  readonly message: string;
};

export type NegativeOutcome = NegativeConfirmationChallenge | NegativeBlocked;

export type NegativeConfirmation = {
  readonly kind: 'confirmed';
  readonly challenge: NegativeConfirmationChallenge;
};

export type NegativeFailure = {
  readonly message: string;
  readonly challenge?: NegativeConfirmationChallenge | undefined;
};

export type NegativeClientKind = 'negative-warning' | 'negative-blocked';

export class NegativeBalanceError extends Error {
  constructor(readonly outcome: NegativeOutcome) {
    super(outcome.message);
    this.name = 'NegativeBalanceError';
  }
}

function outcomeFromCode(code: 'negative' | 'blocked'): NegativeOutcome {
  return code === 'negative'
    ? { kind: 'confirmation-required', code: 'negative', message: ru.negativeWarning }
    : { kind: 'blocked', code: 'blocked', message: ru.negativeBlocked };
}

export function isNegativeOutcome(value: unknown): value is NegativeOutcome {
  if (!value || typeof value !== 'object') return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === 'confirmation-required' || kind === 'blocked';
}

/** 422 `{ code: 'negative' }` asks for explicit confirmation; every other 422 is blocked. */
export function negativeOutcomeFromStatus(status: number, body: unknown): NegativeOutcome | undefined {
  if (status !== 422) return undefined;
  const code = body && typeof body === 'object' && 'code' in body ? body.code : undefined;
  return outcomeFromCode(code === 'negative' ? 'negative' : 'blocked');
}

/** Typed error for local validation that mirrors the server's 422 outcomes. */
export function negativeError(code: 'negative' | 'blocked') {
  return new NegativeBalanceError(outcomeFromCode(code));
}

export function negativeClientKind(outcome: NegativeOutcome): NegativeClientKind {
  return outcome.kind === 'confirmation-required' ? 'negative-warning' : 'negative-blocked';
}

export function negativeOutcomeFromError(error: unknown): NegativeOutcome | undefined {
  if (error instanceof NegativeBalanceError) return error.outcome;
  if (!error || typeof error !== 'object') return undefined;
  const outcome = (error as { negativeOutcome?: unknown }).negativeOutcome;
  if (isNegativeOutcome(outcome)) return outcome;
  const kind = (error as { kind?: unknown }).kind;
  if (kind === 'negative-warning') return outcomeFromCode('negative');
  if (kind === 'negative-blocked') return outcomeFromCode('blocked');
  return undefined;
}

export function negativeFailure(error: unknown): NegativeFailure | undefined {
  const outcome = negativeOutcomeFromError(error);
  if (!outcome) return undefined;
  return outcome.kind === 'confirmation-required'
    ? { message: outcome.message, challenge: outcome }
    : { message: outcome.message };
}

export function isNegativeConfirmationChallenge(
  outcome: NegativeOutcome | undefined,
): outcome is NegativeConfirmationChallenge {
  return outcome?.kind === 'confirmation-required';
}

/** Explicit user action that turns a pending challenge into permission to retry. */
export function confirmNegativeBalance(challenge: NegativeConfirmationChallenge): NegativeConfirmation {
  return { kind: 'confirmed', challenge };
}

/**
 * Encodes the wire flag in one place. Without a confirmation created from an explicit user
 * action the payload is sent without `allowNegative`, and any caller-supplied value is removed.
 */
export function negativeWritePayload<T extends object>(
  input: T,
  confirmation?: NegativeConfirmation,
): Omit<T, 'allowNegative'> & { allowNegative?: true } {
  const payload = { ...(input as Record<string, unknown>) };
  delete payload.allowNegative;
  if (confirmation) payload.allowNegative = true;
  return payload as Omit<T, 'allowNegative'> & { allowNegative?: true };
}
