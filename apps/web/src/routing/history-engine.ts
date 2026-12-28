export const HISTORY_STATE_VERSION = 1;
export const RESTORE_DEADLINE_MS = 250;

export interface HistoryRecordState {
  readonly version: typeof HISTORY_STATE_VERSION;
  readonly epoch: number;
  readonly index: number;
  readonly key: string;
  readonly url: string;
}

export interface HistoryRecordEntry {
  readonly epoch: number;
  readonly index: number;
  readonly url: string;
  readonly active: boolean;
}

export type GuardPhase = 'restoring' | 'confirming';

export interface PendingTarget {
  readonly url: string;
  readonly record: HistoryRecordState | null;
}

export type ConfirmationRequest =
  | {
      readonly kind: 'history';
      readonly currentUrl: string;
      readonly targetUrl: string;
    }
  | {
      readonly kind: 'navigation';
      readonly action: 'push' | 'replace';
      readonly currentUrl: string;
      readonly targetUrl: string;
    };

export type TransitionCause = 'push' | 'replace' | 'popstate' | 'confirm' | 'fallback';

export interface HistoryTransition {
  readonly url: string;
  readonly state: HistoryRecordState;
  readonly cause: TransitionCause;
}

export interface HistoryAdapter {
  state(): unknown;
  location(): string;
  pushState(state: HistoryRecordState, url: string): void;
  replaceState(state: HistoryRecordState, url: string): void;
  go(delta: number): void;
  subscribe(listener: () => void): () => void;
}

export interface TimerAdapter {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface HistoryEngineDependencies {
  readonly history: HistoryAdapter;
  readonly timers: TimerAdapter;
  readonly createKey: () => string;
  readonly isDirty: () => boolean;
  readonly requestConfirmation: (request: ConfirmationRequest) => void;
  readonly onTransition: (transition: HistoryTransition) => void;
}

export interface ReplaceOptions {
  readonly newEpoch?: boolean;
  readonly guard?: boolean;
}

export interface BeforeUnloadEventLike {
  preventDefault(): void;
  returnValue: unknown;
}

interface GuardAttempt {
  readonly id: number;
  readonly expected: HistoryRecordState;
}

interface ArmedTimeout {
  readonly handle: unknown;
}

interface GuardSession {
  readonly id: number;
  phase: GuardPhase;
  readonly pendingTarget: PendingTarget;
  guardHome: HistoryRecordState;
  readonly attempts: GuardAttempt[];
  timeout: ArmedTimeout | null;
}

interface AllowedTransition {
  readonly target: HistoryRecordState;
}

interface ClosedTombstone {
  readonly tokens: HistoryRecordState[];
}

interface PendingNavigation {
  readonly action: 'push' | 'replace';
  readonly url: string;
  readonly newEpoch: boolean;
}

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseHistoryState(value: unknown): HistoryRecordState | null {
  if (!isUnknownRecord(value)) return null;
  const { version, epoch, index, key, url } = value;
  if (version !== HISTORY_STATE_VERSION) return null;
  if (typeof epoch !== 'number' || !Number.isInteger(epoch) || epoch < 0) return null;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return null;
  if (typeof key !== 'string' || key.length === 0) return null;
  if (typeof url !== 'string') return null;
  return { version: HISTORY_STATE_VERSION, epoch, index, key, url };
}

export function isManagedHistoryRecord(
  state: unknown,
  actualUrl: string,
  records: ReadonlyMap<string, HistoryRecordEntry>,
): state is HistoryRecordState {
  const record = parseHistoryState(state);
  if (!record || record.url !== actualUrl) return false;
  const entry = records.get(record.key);
  if (!entry || !entry.active) return false;
  if (entry.epoch !== record.epoch || entry.index !== record.index || entry.url !== record.url) return false;
  let matches = 0;
  for (const candidate of records.values()) {
    if (candidate.active && candidate.epoch === record.epoch && candidate.index === record.index) {
      matches += 1;
    }
  }
  return matches === 1;
}

/** The browser installs a beforeunload listener only while the active form is dirty. */
export function needsBeforeUnload(isDirty: boolean): boolean {
  return isDirty;
}

/** Pure beforeunload handler body; the integration layer attaches it to the browser. */
export function handleBeforeUnload(event: BeforeUnloadEventLike, isDirty: boolean): boolean {
  if (!isDirty) return false;
  event.preventDefault();
  event.returnValue = '';
  return true;
}

function copyRecord(record: HistoryRecordState): HistoryRecordState {
  return {
    version: record.version,
    epoch: record.epoch,
    index: record.index,
    key: record.key,
    url: record.url,
  };
}

function sameRecord(left: HistoryRecordState, right: HistoryRecordState): boolean {
  return (
    left.version === right.version &&
    left.epoch === right.epoch &&
    left.index === right.index &&
    left.key === right.key &&
    left.url === right.url
  );
}

function matchesRecord(state: unknown, actualUrl: string, record: HistoryRecordState): boolean {
  const parsed = parseHistoryState(state);
  return parsed !== null && actualUrl === record.url && sameRecord(parsed, record);
}

export class HistoryEngine {
  private readonly deps: HistoryEngineDependencies;
  private readonly recordMap = new Map<string, HistoryRecordEntry>();
  private currentRecord: HistoryRecordState | null = null;
  private started = false;
  private disposed = false;
  private unsubscribe: (() => void) | null = null;
  private epochSequence = 0;
  private guardSequence = 0;
  private attemptSequence = 0;
  private guardSession: GuardSession | null = null;
  private allowedTransition: AllowedTransition | null = null;
  private tombstone: ClosedTombstone | null = null;
  private pendingNavigation: PendingNavigation | null = null;

  constructor(deps: HistoryEngineDependencies) {
    this.deps = deps;
  }

  start(): HistoryRecordState {
    if (this.disposed) throw new Error('History engine has been disposed');
    if (this.started) return this.requireCurrent();
    this.started = true;
    this.unsubscribe = this.deps.history.subscribe(() => {
      this.handlePopState();
    });
    const url = this.deps.history.location();
    const replaced = this.deps.history.state();
    return copyRecord(this.replacePositionWithNewEpoch(url, replaced));
  }

  get current(): HistoryRecordState {
    return copyRecord(this.requireCurrent());
  }

  get phase(): GuardPhase | null {
    return this.guardSession?.phase ?? null;
  }

  get pendingTarget(): PendingTarget | null {
    const guard = this.guardSession;
    if (!guard) return null;
    const record = guard.pendingTarget.record;
    return { url: guard.pendingTarget.url, record: record ? copyRecord(record) : null };
  }

  get guardHome(): HistoryRecordState | null {
    const guard = this.guardSession;
    return guard ? copyRecord(guard.guardHome) : null;
  }

  get records(): ReadonlyMap<string, HistoryRecordEntry> {
    return new Map(this.recordMap);
  }

  isManaged(state: unknown, url = this.deps.history.location()): boolean {
    return isManagedHistoryRecord(state, url, this.recordMap);
  }

  push(url: string): void {
    if (!this.started || this.disposed) return;
    if (this.guardSession || this.allowedTransition || this.pendingNavigation) return;
    if (this.deps.isDirty()) {
      this.pendingNavigation = { action: 'push', url, newEpoch: false };
      this.deps.requestConfirmation({
        kind: 'navigation',
        action: 'push',
        currentUrl: this.requireCurrent().url,
        targetUrl: url,
      });
      return;
    }
    this.applyPush(url);
  }

  replace(url: string, options: ReplaceOptions = {}): void {
    if (!this.started || this.disposed) return;
    if (this.guardSession || this.allowedTransition || this.pendingNavigation) return;
    const newEpoch = options.newEpoch === true;
    const guard = options.guard !== false;
    if (guard && this.deps.isDirty()) {
      this.pendingNavigation = { action: 'replace', url, newEpoch };
      this.deps.requestConfirmation({
        kind: 'navigation',
        action: 'replace',
        currentUrl: this.requireCurrent().url,
        targetUrl: url,
      });
      return;
    }
    this.applyReplace(url, newEpoch);
  }

  confirm(): boolean {
    if (!this.started || this.disposed) return false;
    const guard = this.guardSession;
    if (guard) {
      if (guard.phase !== 'confirming') return false;
      this.confirmGuard(guard);
      return true;
    }
    const pending = this.pendingNavigation;
    if (pending) {
      this.pendingNavigation = null;
      if (pending.action === 'push') this.applyPush(pending.url);
      else this.applyReplace(pending.url, pending.newEpoch);
      return true;
    }
    return false;
  }

  cancel(): boolean {
    if (!this.started || this.disposed) return false;
    const guard = this.guardSession;
    if (guard) {
      if (guard.phase !== 'confirming') return false;
      this.cancelGuard(guard);
      return true;
    }
    if (this.pendingNavigation) {
      this.pendingNavigation = null;
      return true;
    }
    return false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.guardSession) this.clearDeadline(this.guardSession);
    this.guardSession = null;
    this.allowedTransition = null;
    this.tombstone = null;
    this.pendingNavigation = null;
    if (this.unsubscribe) {
      const unsubscribe = this.unsubscribe;
      this.unsubscribe = null;
      unsubscribe();
    }
  }

  private requireCurrent(): HistoryRecordState {
    if (!this.currentRecord) throw new Error('History engine has not been started');
    return this.currentRecord;
  }

  private managedRecord(state: unknown, actualUrl: string): HistoryRecordState | null {
    return isManagedHistoryRecord(state, actualUrl, this.recordMap) ? parseHistoryState(state) : null;
  }

  private isRecordActive(record: HistoryRecordState): boolean {
    return isManagedHistoryRecord(record, record.url, this.recordMap);
  }

  private nextKey(): string {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const key = this.deps.createKey();
      if (typeof key !== 'string' || key.length === 0) {
        throw new Error('History key generator must return a non-empty string');
      }
      if (!this.recordMap.has(key)) return key;
    }
    throw new Error('History key generator did not produce a unique key');
  }

  private nextEpoch(): number {
    this.epochSequence += 1;
    return this.epochSequence;
  }

  private nextAttemptId(): number {
    this.attemptSequence += 1;
    return this.attemptSequence;
  }

  private deactivateReplacedRecord(state: unknown): void {
    const parsed = parseHistoryState(state);
    if (!parsed) return;
    const entry = this.recordMap.get(parsed.key);
    if (!entry) return;
    if (entry.epoch !== parsed.epoch || entry.index !== parsed.index) return;
    this.recordMap.set(parsed.key, { ...entry, active: false });
  }

  private replacePositionWithNewEpoch(url: string, replacedState: unknown): HistoryRecordState {
    this.deactivateReplacedRecord(replacedState);
    const epoch = this.nextEpoch();
    const key = this.nextKey();
    const state: HistoryRecordState = {
      version: HISTORY_STATE_VERSION,
      epoch,
      index: 0,
      key,
      url,
    };
    this.recordMap.set(key, { epoch, index: 0, url, active: true });
    this.deps.history.replaceState(state, url);
    this.currentRecord = state;
    return state;
  }

  private applyPush(url: string): void {
    const current = this.requireCurrent();
    for (const [key, entry] of this.recordMap) {
      if (!entry.active) continue;
      if (entry.epoch !== current.epoch || entry.index > current.index) {
        this.recordMap.set(key, { ...entry, active: false });
      }
    }
    const key = this.nextKey();
    const state: HistoryRecordState = {
      version: HISTORY_STATE_VERSION,
      epoch: current.epoch,
      index: current.index + 1,
      key,
      url,
    };
    this.recordMap.set(key, { epoch: state.epoch, index: state.index, url, active: true });
    this.deps.history.pushState(state, url);
    this.currentRecord = state;
    this.tombstone = null;
    this.deps.onTransition({ url, state: copyRecord(state), cause: 'push' });
  }

  private applyReplace(url: string, newEpoch: boolean): void {
    if (newEpoch) {
      const state = this.replacePositionWithNewEpoch(url, this.deps.history.state());
      this.tombstone = null;
      this.deps.onTransition({ url: state.url, state: copyRecord(state), cause: 'replace' });
      return;
    }
    const current = this.requireCurrent();
    const state: HistoryRecordState = {
      version: current.version,
      epoch: current.epoch,
      index: current.index,
      key: current.key,
      url,
    };
    const entry = this.recordMap.get(current.key);
    if (entry && entry.active && entry.epoch === current.epoch && entry.index === current.index) {
      this.recordMap.set(current.key, { ...entry, url });
    }
    this.deps.history.replaceState(state, url);
    this.currentRecord = state;
    this.tombstone = null;
    this.deps.onTransition({ url: state.url, state: copyRecord(state), cause: 'replace' });
  }

  private armDeadline(guard: GuardSession): void {
    const handle = this.deps.timers.setTimeout(() => {
      guard.timeout = null;
      this.handleRestoreTimeout(guard.id);
    }, RESTORE_DEADLINE_MS);
    guard.timeout = { handle };
  }

  private clearDeadline(guard: GuardSession): void {
    const timeout = guard.timeout;
    if (!timeout) return;
    guard.timeout = null;
    this.deps.timers.clearTimeout(timeout.handle);
  }

  private handleRestoreTimeout(guardId: number): void {
    if (this.disposed) return;
    const guard = this.guardSession;
    if (!guard || guard.id !== guardId || guard.phase !== 'restoring') return;
    this.applyGuardFallback(guard, this.deps.history.state());
  }

  private enterConfirming(guard: GuardSession): void {
    if (guard.phase === 'confirming') return;
    guard.phase = 'confirming';
    this.clearDeadline(guard);
    this.deps.requestConfirmation({
      kind: 'history',
      currentUrl: this.requireCurrent().url,
      targetUrl: guard.pendingTarget.url,
    });
  }

  private applyGuardFallback(guard: GuardSession, actualState: unknown): void {
    const visibleUrl = this.requireCurrent().url;
    const copy = this.replacePositionWithNewEpoch(visibleUrl, actualState);
    guard.guardHome = copy;
    this.enterConfirming(guard);
  }

  private beginManagedGuard(target: HistoryRecordState, actualState: unknown): void {
    const home = this.requireCurrent();
    if (sameRecord(home, target)) return;
    this.guardSequence += 1;
    const guard: GuardSession = {
      id: this.guardSequence,
      phase: 'restoring',
      pendingTarget: { url: target.url, record: copyRecord(target) },
      guardHome: copyRecord(home),
      attempts: [],
      timeout: null,
    };
    this.guardSession = guard;
    this.tombstone = null;
    this.armDeadline(guard);
    this.issueRestoreGo(guard, target, actualState);
  }

  private beginFallbackGuard(targetUrl: string, actualState: unknown): void {
    this.guardSequence += 1;
    const guard: GuardSession = {
      id: this.guardSequence,
      phase: 'restoring',
      pendingTarget: { url: targetUrl, record: null },
      guardHome: copyRecord(this.requireCurrent()),
      attempts: [],
      timeout: null,
    };
    this.guardSession = guard;
    this.tombstone = null;
    this.applyGuardFallback(guard, actualState);
  }

  private issueRestoreGo(guard: GuardSession, from: HistoryRecordState, actualState: unknown): void {
    const delta = guard.guardHome.index - from.index;
    if (delta === 0) {
      this.applyGuardFallback(guard, actualState);
      return;
    }
    guard.attempts.push({ id: this.nextAttemptId(), expected: copyRecord(guard.guardHome) });
    this.deps.history.go(delta);
  }

  private consumeAttemptMatching(guard: GuardSession, state: unknown, actualUrl: string): void {
    const index = guard.attempts.findIndex((attempt) => matchesRecord(state, actualUrl, attempt.expected));
    if (index >= 0) guard.attempts.splice(index, 1);
  }

  private handleGuardPopState(guard: GuardSession): void {
    const actualState = this.deps.history.state();
    const actualUrl = this.deps.history.location();
    if (matchesRecord(actualState, actualUrl, guard.guardHome)) {
      this.consumeAttemptMatching(guard, actualState, actualUrl);
      if (guard.phase === 'restoring') this.enterConfirming(guard);
      return;
    }
    this.consumeAttemptMatching(guard, actualState, actualUrl);
    const managed = this.managedRecord(actualState, actualUrl);
    if (managed && managed.epoch === guard.guardHome.epoch) {
      this.issueRestoreGo(guard, managed, actualState);
      return;
    }
    this.applyGuardFallback(guard, actualState);
  }

  private storeTombstone(tokens: readonly HistoryRecordState[]): void {
    if (tokens.length === 0) {
      this.tombstone = null;
      return;
    }
    this.tombstone = { tokens: tokens.map(copyRecord) };
  }

  private confirmGuard(guard: GuardSession): void {
    this.clearDeadline(guard);
    this.guardSession = null;
    const actualState = this.deps.history.state();
    const actualUrl = this.deps.history.location();
    const home = guard.guardHome;
    const pending = guard.pendingTarget;
    const actual = this.managedRecord(actualState, actualUrl);
    const atHome = actual !== null && sameRecord(actual, home) && this.isRecordActive(home);
    const target = pending.record;
    const targetUsable = target !== null && target.epoch === home.epoch && this.isRecordActive(target);
    if (atHome && targetUsable && target !== null) {
      this.allowedTransition = { target: copyRecord(target) };
      this.storeTombstone(guard.attempts.map((attempt) => attempt.expected));
      this.deps.history.go(target.index - home.index);
      return;
    }
    const tPrime = this.replacePositionWithNewEpoch(pending.url, actualState);
    this.storeTombstone(guard.attempts.map((attempt) => attempt.expected));
    this.deps.onTransition({ url: tPrime.url, state: copyRecord(tPrime), cause: 'fallback' });
  }

  private cancelGuard(guard: GuardSession): void {
    this.clearDeadline(guard);
    this.guardSession = null;
    const actualState = this.deps.history.state();
    const actualUrl = this.deps.history.location();
    const home = guard.guardHome;
    const actual = this.managedRecord(actualState, actualUrl);
    const atHome = actual !== null && sameRecord(actual, home) && this.isRecordActive(home);
    if (atHome) {
      this.currentRecord = home;
    } else {
      this.replacePositionWithNewEpoch(this.requireCurrent().url, actualState);
    }
    this.storeTombstone(guard.attempts.map((attempt) => attempt.expected));
  }

  private findTombstoneMatch(state: unknown, actualUrl: string): number {
    if (!this.tombstone) return -1;
    return this.tombstone.tokens.findIndex((token) => matchesRecord(state, actualUrl, token));
  }

  private absorbTombstone(index: number, actualState: unknown, actualUrl: string): void {
    const tombstone = this.tombstone;
    if (!tombstone) return;
    tombstone.tokens.splice(index, 1);
    if (tombstone.tokens.length === 0) this.tombstone = null;
    const current = this.requireCurrent();
    const actual = this.managedRecord(actualState, actualUrl);
    if (actual === null || !sameRecord(actual, current)) {
      this.replacePositionWithNewEpoch(current.url, actualState);
    }
  }

  private handleAllowedPopState(actualState: unknown, actualUrl: string): void {
    const allowed = this.allowedTransition;
    if (!allowed) return;
    const actual = this.managedRecord(actualState, actualUrl);
    if (actual !== null && sameRecord(actual, allowed.target) && this.isRecordActive(allowed.target)) {
      this.allowedTransition = null;
      this.currentRecord = copyRecord(actual);
      this.deps.onTransition({ url: actual.url, state: copyRecord(actual), cause: 'confirm' });
      return;
    }
    const tombstoneIndex = this.findTombstoneMatch(actualState, actualUrl);
    if (tombstoneIndex >= 0) {
      const target = allowed.target;
      this.allowedTransition = null;
      this.absorbTombstoneTokenOnly(tombstoneIndex);
      const tPrime = this.replacePositionWithNewEpoch(target.url, actualState);
      this.deps.onTransition({ url: tPrime.url, state: copyRecord(tPrime), cause: 'fallback' });
      return;
    }
    this.allowedTransition = null;
    const tPrime = this.replacePositionWithNewEpoch(allowed.target.url, actualState);
    this.deps.onTransition({ url: tPrime.url, state: copyRecord(tPrime), cause: 'fallback' });
  }

  private absorbTombstoneTokenOnly(index: number): void {
    const tombstone = this.tombstone;
    if (!tombstone) return;
    tombstone.tokens.splice(index, 1);
    if (tombstone.tokens.length === 0) this.tombstone = null;
  }

  private handlePopState(): void {
    if (!this.started || this.disposed) return;
    this.pendingNavigation = null;
    const actualState = this.deps.history.state();
    const actualUrl = this.deps.history.location();
    const guard = this.guardSession;
    if (guard) {
      this.handleGuardPopState(guard);
      return;
    }
    if (this.allowedTransition) {
      this.handleAllowedPopState(actualState, actualUrl);
      return;
    }
    const tombstoneIndex = this.findTombstoneMatch(actualState, actualUrl);
    if (tombstoneIndex >= 0) {
      this.absorbTombstone(tombstoneIndex, actualState, actualUrl);
      return;
    }
    if (this.tombstone) this.tombstone = null;
    const managed = this.managedRecord(actualState, actualUrl);
    if (!this.deps.isDirty()) {
      this.tombstone = null;
      if (managed) {
        if (managed.epoch === this.requireCurrent().epoch) {
          if (sameRecord(managed, this.requireCurrent())) return;
          this.currentRecord = copyRecord(managed);
          this.deps.onTransition({ url: managed.url, state: copyRecord(managed), cause: 'popstate' });
          return;
        }
        const reset = this.replacePositionWithNewEpoch(managed.url, actualState);
        this.deps.onTransition({ url: reset.url, state: copyRecord(reset), cause: 'popstate' });
        return;
      }
      const reset = this.replacePositionWithNewEpoch(actualUrl, actualState);
      this.deps.onTransition({ url: reset.url, state: copyRecord(reset), cause: 'popstate' });
      return;
    }
    if (managed) {
      if (managed.epoch === this.requireCurrent().epoch) {
        if (sameRecord(managed, this.requireCurrent())) return;
        this.beginManagedGuard(managed, actualState);
        return;
      }
      this.beginFallbackGuard(managed.url, actualState);
      return;
    }
    this.beginFallbackGuard(actualUrl, actualState);
  }
}

export function createHistoryEngine(deps: HistoryEngineDependencies): HistoryEngine {
  return new HistoryEngine(deps);
}
