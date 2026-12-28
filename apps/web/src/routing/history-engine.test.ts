import { describe, expect, test } from 'vitest';
import {
  HISTORY_STATE_VERSION,
  RESTORE_DEADLINE_MS,
  createHistoryEngine,
  handleBeforeUnload,
  isManagedHistoryRecord,
  needsBeforeUnload,
  parseHistoryState,
  type BeforeUnloadEventLike,
  type ConfirmationRequest,
  type HistoryAdapter,
  type HistoryEngine,
  type HistoryRecordEntry,
  type HistoryRecordState,
  type HistoryTransition,
  type TimerAdapter,
} from './history-engine';

interface StackEntry {
  url: string;
  state: unknown;
}

class FakeHistory implements HistoryAdapter {
  entries: StackEntry[] = [{ url: '/', state: null }];
  pointer = 0;
  autoGo = false;
  readonly listeners = new Set<() => void>();
  readonly goCalls: number[] = [];
  readonly pendingGo: number[] = [];

  state(): unknown {
    return this.currentEntry().state;
  }

  location(): string {
    return this.currentEntry().url;
  }

  pushState(state: HistoryRecordState, url: string): void {
    this.entries = [...this.entries.slice(0, this.pointer + 1), { state, url }];
    this.pointer = this.entries.length - 1;
  }

  replaceState(state: HistoryRecordState, url: string): void {
    this.entries[this.pointer] = { state, url };
  }

  go(delta: number): void {
    this.goCalls.push(delta);
    if (this.autoGo) {
      this.moveBy(delta);
      this.dispatch();
      return;
    }
    this.pendingGo.push(delta);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  popTo(index: number): StackEntry {
    this.pointer = index;
    const entry = this.currentEntry();
    this.dispatch();
    return entry;
  }

  completeNextGo(): StackEntry {
    const delta = this.pendingGo.shift();
    if (delta === undefined) throw new Error('No pending history.go call');
    this.moveBy(delta);
    const entry = this.currentEntry();
    this.dispatch();
    return entry;
  }

  setStack(entries: StackEntry[], pointer: number): void {
    this.entries = entries;
    this.pointer = pointer;
  }

  currentEntry(): StackEntry {
    return entryAt(this, this.pointer);
  }

  private moveBy(delta: number): void {
    const next = this.pointer + delta;
    this.pointer = Math.max(0, Math.min(this.entries.length - 1, next));
  }

  private dispatch(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

class FakeClock implements TimerAdapter {
  now = 0;
  private sequence = 0;
  private readonly scheduled = new Map<number, { callback: () => void; at: number }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    this.sequence += 1;
    const id = this.sequence;
    this.scheduled.set(id, { callback, at: this.now + delayMs });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.scheduled.delete(handle);
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const next = this.nextTimer(target);
      if (!next) break;
      this.scheduled.delete(next.id);
      this.now = next.at;
      next.callback();
    }
    this.now = target;
  }

  get count(): number {
    return this.scheduled.size;
  }

  private nextTimer(target: number): { id: number; at: number; callback: () => void } | undefined {
    let next: { id: number; at: number; callback: () => void } | undefined;
    for (const [id, timer] of this.scheduled) {
      if (timer.at > target) continue;
      if (!next || timer.at < next.at || (timer.at === next.at && id < next.id)) {
        next = { id, at: timer.at, callback: timer.callback };
      }
    }
    return next;
  }
}

interface Harness {
  engine: HistoryEngine;
  history: FakeHistory;
  clock: FakeClock;
  dirty: { value: boolean };
  confirmations: ConfirmationRequest[];
  transitions: HistoryTransition[];
}

interface StartedHarness extends Harness {
  initial: HistoryRecordState;
}

function entryAt(history: FakeHistory, index: number): StackEntry {
  const entry = history.entries[index];
  if (!entry) throw new Error(`Missing history entry at ${index}`);
  return entry;
}

function record(value: unknown): HistoryRecordState {
  const parsed = parseHistoryState(value);
  if (!parsed) throw new Error('Expected a history record');
  return parsed;
}

function stateAt(history: FakeHistory, index: number): HistoryRecordState {
  return record(entryAt(history, index).state);
}

function createHarness(options: { dirty?: boolean; autoGo?: boolean } = {}): Harness {
  const history = new FakeHistory();
  history.autoGo = options.autoGo === true;
  const clock = new FakeClock();
  let keySequence = 0;
  const dirty = { value: options.dirty === true };
  const confirmations: ConfirmationRequest[] = [];
  const transitions: HistoryTransition[] = [];
  const engine = createHistoryEngine({
    history,
    timers: clock,
    createKey: () => {
      keySequence += 1;
      return `k${keySequence}`;
    },
    isDirty: () => dirty.value,
    requestConfirmation: (request) => {
      confirmations.push(request);
    },
    onTransition: (transition) => {
      transitions.push(transition);
    },
  });
  return { engine, history, clock, dirty, confirmations, transitions };
}

function startedHarness(options: { dirty?: boolean; autoGo?: boolean } = {}): StartedHarness {
  const harness = createHarness(options);
  const initial = harness.engine.start();
  return { ...harness, initial };
}

function pushClean(harness: Harness, url: string): void {
  const previous = harness.dirty.value;
  harness.dirty.value = false;
  harness.engine.push(url);
  harness.dirty.value = previous;
}

describe('история экранов', () => {
  test('размечает стартовую запись и сохраняет эпоху при push и обычном replace', () => {
    const harness = startedHarness();
    const { engine, history, transitions } = harness;

    expect(harness.initial).toEqual({
      version: HISTORY_STATE_VERSION,
      epoch: 1,
      index: 0,
      key: 'k1',
      url: '/',
    });
    expect(stateAt(history, 0)).toEqual(harness.initial);
    expect(history.entries).toHaveLength(1);
    expect(engine.records.get('k1')).toEqual({ epoch: 1, index: 0, url: '/', active: true });
    expect(engine.start()).toEqual(harness.initial);
    expect(history.entries).toHaveLength(1);

    engine.push('/a');
    expect(stateAt(history, 1)).toEqual({ version: 1, epoch: 1, index: 1, key: 'k2', url: '/a' });
    expect(engine.records.get('k2')).toEqual({ epoch: 1, index: 1, url: '/a', active: true });
    expect(history.entries).toHaveLength(2);
    expect(transitions).toHaveLength(1);
    expect(transitions[0]?.url).toBe('/a');
    expect(transitions[0]?.cause).toBe('push');

    engine.replace('/a?scope=1');
    expect(history.pointer).toBe(1);
    expect(stateAt(history, 1)).toEqual({
      version: 1,
      epoch: 1,
      index: 1,
      key: 'k2',
      url: '/a?scope=1',
    });
    expect(engine.records.get('k2')).toEqual({
      epoch: 1,
      index: 1,
      url: '/a?scope=1',
      active: true,
    });
    expect(history.entries).toHaveLength(2);
    expect(transitions.at(-1)?.cause).toBe('replace');
    expect(transitions.at(-1)?.url).toBe('/a?scope=1');
  });

  test('специальный replace создаёт новую эпоху и атомарно деактивирует прежний ключ', () => {
    const harness = startedHarness();
    const { engine, history, transitions } = harness;
    engine.push('/a');
    const previous = stateAt(history, 1);

    engine.replace('/b', { newEpoch: true });

    const next = stateAt(history, 1);
    expect(next.epoch).not.toBe(previous.epoch);
    expect(next.index).toBe(0);
    expect(next.key).not.toBe(previous.key);
    expect(next.url).toBe('/b');
    expect(engine.records.get(previous.key)?.active).toBe(false);
    expect(engine.records.get(next.key)?.active).toBe(true);
    expect(engine.isManaged(previous, '/a')).toBe(false);
    expect(engine.isManaged(next, '/b')).toBe(true);
    expect(history.entries).toHaveLength(2);
    expect(transitions.at(-1)?.cause).toBe('replace');
    expect(transitions.at(-1)?.url).toBe('/b');
  });

  test('push после «Назад» очищает forward-ветку в текущей и других эпохах', () => {
    const sameEpoch = startedHarness();
    sameEpoch.engine.push('/a');
    sameEpoch.engine.push('/b');
    sameEpoch.engine.push('/c');
    sameEpoch.dirty.value = false;
    sameEpoch.history.popTo(1);
    const forwardKey = stateAt(sameEpoch.history, 2).key;
    sameEpoch.engine.push('/d');
    expect(sameEpoch.engine.records.get(forwardKey)?.active).toBe(false);
    expect(sameEpoch.engine.records.get('k1')?.active).toBe(true);
    expect(stateAt(sameEpoch.history, 2)).toMatchObject({ epoch: 1, index: 2, key: 'k5', url: '/d' });
    expect(sameEpoch.history.entries).toHaveLength(3);
    expect(sameEpoch.history.pointer).toBe(2);

    const otherEpoch = startedHarness();
    otherEpoch.engine.push('/a');
    otherEpoch.engine.push('/b');
    otherEpoch.dirty.value = false;
    otherEpoch.history.popTo(1);
    otherEpoch.engine.replace('/a-copy', { newEpoch: true });
    const copyKey = stateAt(otherEpoch.history, 1).key;
    const oldForwardKey = stateAt(otherEpoch.history, 2).key;
    expect(otherEpoch.engine.records.get(oldForwardKey)?.active).toBe(true);
    expect(otherEpoch.engine.records.get('k1')?.active).toBe(true);
    otherEpoch.engine.push('/c');
    expect(otherEpoch.engine.records.get('k1')?.active).toBe(false);
    expect(otherEpoch.engine.records.get(oldForwardKey)?.active).toBe(false);
    expect(otherEpoch.engine.records.get(copyKey)?.active).toBe(true);
    const next = stateAt(otherEpoch.history, 2);
    expect(next).toMatchObject({ epoch: 2, index: 1, url: '/c' });
    expect(next.key).toBe('k5');
    expect(otherEpoch.history.entries).toHaveLength(3);
    expect(otherEpoch.history.pointer).toBe(2);
  });

  test('валидирует запись по версии, эпохе, индексу, ключу, URL и карте', () => {
    const valid: HistoryRecordState = {
      version: HISTORY_STATE_VERSION,
      epoch: 5,
      index: 2,
      key: 'a',
      url: '/a',
    };
    const records = new Map<string, HistoryRecordEntry>([['a', { epoch: 5, index: 2, url: '/a', active: true }]]);
    expect(isManagedHistoryRecord(valid, '/a', records)).toBe(true);

    for (const state of [
      null,
      undefined,
      'state',
      {},
      { ...valid, version: 2 },
      { ...valid, epoch: 0.5 },
      { ...valid, epoch: -1 },
      { ...valid, epoch: 6 },
      { ...valid, index: 1.5 },
      { ...valid, index: -1 },
      { ...valid, index: 3 },
      { ...valid, key: '' },
      { ...valid, key: 'foreign' },
      { ...valid, url: '/other' },
      { ...valid, version: undefined },
    ]) {
      expect(isManagedHistoryRecord(state, '/a', records)).toBe(false);
    }
    expect(isManagedHistoryRecord(valid, '/other', records)).toBe(false);

    const inactive = new Map<string, HistoryRecordEntry>([['a', { epoch: 5, index: 2, url: '/a', active: false }]]);
    expect(isManagedHistoryRecord(valid, '/a', inactive)).toBe(false);

    const wrongMap = new Map<string, HistoryRecordEntry>([['a', { epoch: 5, index: 3, url: '/a', active: true }]]);
    expect(isManagedHistoryRecord(valid, '/a', wrongMap)).toBe(false);

    const duplicate = new Map<string, HistoryRecordEntry>([
      ['a', { epoch: 5, index: 2, url: '/a', active: true }],
      ['b', { epoch: 5, index: 2, url: '/b', active: true }],
    ]);
    expect(isManagedHistoryRecord(valid, '/a', duplicate)).toBe(false);
    expect(isManagedHistoryRecord({ ...valid, key: 'b', url: '/b' }, '/b', duplicate)).toBe(false);
  });

  test('popstate без проверки открывает управляемую запись и сбрасывает эпоху для чужой', () => {
    const harness = startedHarness();
    const { engine, history, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    const a = stateAt(history, 1);
    const b = stateAt(history, 2);
    transitions.length = 0;

    history.popTo(1);
    expect(engine.current).toEqual(a);
    expect(transitions.at(-1)).toMatchObject({ url: '/a', cause: 'popstate' });
    expect(stateAt(history, 1)).toEqual(a);
    expect(stateAt(history, 2)).toEqual(b);
    expect(history.entries).toHaveLength(3);

    history.popTo(2);
    expect(engine.current).toEqual(b);
    expect(transitions.at(-1)).toMatchObject({ url: '/b', cause: 'popstate' });

    history.popTo(1);
    engine.replace('/a-new', { newEpoch: true });
    const fresh = stateAt(history, 1);
    expect(fresh.epoch).not.toBe(a.epoch);
    expect(history.entries).toHaveLength(3);

    history.popTo(2);
    const reset = stateAt(history, 2);
    expect(reset.epoch).not.toBe(b.epoch);
    expect(reset.index).toBe(0);
    expect(reset.key).not.toBe(b.key);
    expect(reset.url).toBe('/b');
    expect(engine.current).toEqual(reset);
    expect(engine.records.get(b.key)?.active).toBe(false);
    expect(engine.records.get(fresh.key)?.active).toBe(true);
    expect(transitions.at(-1)).toMatchObject({ url: '/b', cause: 'popstate' });
    expect(history.entries).toHaveLength(3);
  });

  test('popstate с state=null и повреждённым состоянием использует fallback без проверки', () => {
    const harness = startedHarness();
    const { engine, history, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    const a = stateAt(history, 1);
    const b = stateAt(history, 2);
    history.entries[1] = {
      url: '/a',
      state: { ...a, url: '/tampered', version: HISTORY_STATE_VERSION },
    };
    history.entries[0] = { url: '/legacy', state: { version: 1, epoch: 99, index: 0, key: 'x', url: '/legacy' } };
    transitions.length = 0;

    history.popTo(0);
    const legacy = stateAt(history, 0);
    expect(legacy.epoch).not.toBe(1);
    expect(legacy.index).toBe(0);
    expect(legacy.url).toBe('/legacy');
    expect(engine.current).toEqual(legacy);
    expect(transitions.at(-1)).toMatchObject({ url: '/legacy', cause: 'popstate' });
    expect(history.entries).toHaveLength(3);
    expect(stateAt(history, 2)).toEqual(b);

    history.popTo(1);
    const replaced = stateAt(history, 1);
    expect(replaced.epoch).not.toBe(legacy.epoch);
    expect(replaced.index).toBe(0);
    expect(replaced.key).not.toBe(a.key);
    expect(replaced.url).toBe('/a');
    expect(engine.current).toEqual(replaced);
    expect(engine.records.size).toBe(5);
  });

  test('проверка управляемой записи «Назад»: отказ сохраняет стек, согласие переводит без дублирования', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    const target = stateAt(history, 2);
    const home = stateAt(history, 3);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(2);

    expect(engine.phase).toBe('restoring');
    expect(confirmations).toHaveLength(0);
    expect(clock.count).toBe(1);
    expect(history.goCalls).toEqual([1]);
    expect(engine.current).toEqual(home);
    expect(engine.pendingTarget).toEqual({ url: '/b', record: target });
    expect(engine.guardHome).toEqual(home);
    expect(stateAt(history, 2)).toEqual(target);

    history.completeNextGo();
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/c', targetUrl: '/b' });
    expect(clock.count).toBe(0);
    expect(history.entries).toHaveLength(4);
    expect(transitions).toHaveLength(0);

    expect(engine.cancel()).toBe(true);
    expect(engine.phase).toBeNull();
    expect(engine.current).toEqual(home);
    expect(stateAt(history, 3)).toEqual(home);
    expect(stateAt(history, 2)).toEqual(target);
    expect(engine.records.get(target.key)?.active).toBe(true);
    expect(history.entries).toHaveLength(4);
    expect(confirmations).toHaveLength(1);

    history.popTo(2);
    expect(engine.phase).toBe('restoring');
    history.completeNextGo();
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(2);
    expect(engine.confirm()).toBe(true);
    expect(engine.phase).toBeNull();
    expect(history.goCalls).toEqual([1, 1, -1]);
    expect(engine.current).toEqual(home);
    expect(transitions).toHaveLength(0);

    history.completeNextGo();
    expect(engine.current).toEqual(target);
    expect(stateAt(history, 2)).toEqual(target);
    expect(transitions.at(-1)).toEqual({ url: '/b', state: target, cause: 'confirm' });
    expect(confirmations).toHaveLength(2);
    expect(history.entries).toHaveLength(4);
    expect(engine.records.size).toBe(4);
  });

  test('проверка управляемой записи «Вперёд»: отказ и согласие сохраняют соседей', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    dirty.value = false;
    history.popTo(0);
    const home = stateAt(history, 0);
    const target = stateAt(history, 1);
    const forward = stateAt(history, 2);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(1);
    expect(engine.phase).toBe('restoring');
    expect(history.goCalls).toEqual([-1]);
    history.completeNextGo();
    expect(engine.phase).toBe('confirming');
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/', targetUrl: '/a' });
    expect(clock.count).toBe(0);
    engine.cancel();
    expect(engine.current).toEqual(home);
    expect(stateAt(history, 0)).toEqual(home);
    expect(stateAt(history, 1)).toEqual(target);
    expect(stateAt(history, 2)).toEqual(forward);
    expect(history.entries).toHaveLength(3);
    expect(transitions).toHaveLength(0);

    history.popTo(1);
    history.completeNextGo();
    expect(engine.confirm()).toBe(true);
    expect(history.goCalls).toEqual([-1, -1, 1]);
    history.completeNextGo();
    expect(engine.current).toEqual(target);
    expect(transitions.at(-1)?.url).toBe('/a');
    expect(stateAt(history, 2)).toEqual(forward);
    expect(history.entries).toHaveLength(3);
    expect(confirmations).toHaveLength(2);
  });

  test('несколько forward-записей: fallback заменяет только целевую позицию', () => {
    const harness = startedHarness();
    const { engine, history, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/t2');
    pushClean(harness, '/t3');
    dirty.value = false;
    history.popTo(0);
    const home = stateAt(history, 0);
    const t2 = stateAt(history, 1);
    const t3 = stateAt(history, 2);
    history.setStack(
      [
        { url: '/', state: home },
        { url: '/t1', state: null },
        { url: '/t2', state: t2 },
        { url: '/t3', state: t3 },
      ],
      0,
    );
    dirty.value = true;
    transitions.length = 0;

    history.popTo(1);
    expect(engine.phase).toBe('confirming');
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/', targetUrl: '/t1' });
    expect(entryAt(history, 1).url).toBe('/');
    expect(stateAt(history, 1).epoch).not.toBe(home.epoch);
    expect(stateAt(history, 2)).toEqual(t2);
    expect(stateAt(history, 3)).toEqual(t3);
    expect(history.entries).toHaveLength(4);
    expect(transitions).toHaveLength(0);

    engine.cancel();
    expect(stateAt(history, 1).url).toBe('/');
    expect(stateAt(history, 2)).toEqual(t2);
    expect(stateAt(history, 3)).toEqual(t3);
    expect(history.entries).toHaveLength(4);
    dirty.value = false;
    history.popTo(2);
    expect(transitions.at(-1)?.url).toBe('/t2');
    history.popTo(3);
    expect(transitions.at(-1)?.url).toBe('/t3');
    expect(history.entries).toHaveLength(4);

    const consent = startedHarness();
    pushClean(consent, '/t2');
    pushClean(consent, '/t3');
    consent.dirty.value = false;
    consent.history.popTo(0);
    const cHome = stateAt(consent.history, 0);
    const cT2 = stateAt(consent.history, 1);
    const cT3 = stateAt(consent.history, 2);
    consent.history.setStack(
      [
        { url: '/', state: cHome },
        { url: '/t1', state: null },
        { url: '/t2', state: cT2 },
        { url: '/t3', state: cT3 },
      ],
      0,
    );
    consent.dirty.value = true;
    consent.history.popTo(1);
    expect(consent.confirmations).toHaveLength(1);
    consent.engine.confirm();
    expect(stateAt(consent.history, 1)).toMatchObject({ index: 0, url: '/t1' });
    expect(stateAt(consent.history, 1).epoch).not.toBe(cHome.epoch);
    expect(stateAt(consent.history, 2)).toEqual(cT2);
    expect(stateAt(consent.history, 3)).toEqual(cT3);
    expect(consent.history.entries).toHaveLength(4);
    expect(consent.transitions.at(-1)).toMatchObject({ url: '/t1', cause: 'fallback' });
    expect(consent.confirmations).toHaveLength(1);
    consent.dirty.value = false;
    consent.history.popTo(2);
    expect(consent.transitions.at(-1)?.url).toBe('/t2');
    consent.history.popTo(3);
    expect(consent.transitions.at(-1)?.url).toBe('/t3');
    expect(consent.history.entries).toHaveLength(4);
  });

  test('таблица fallback «Назад» и «Вперёд»: отказ и согласие сохраняют соседей', () => {
    const back = startedHarness();
    pushClean(back, '/c');
    pushClean(back, '/f');
    back.dirty.value = false;
    back.history.popTo(1);
    const n = stateAt(back.history, 0);
    const c = stateAt(back.history, 1);
    const f = stateAt(back.history, 2);
    back.history.setStack(
      [
        { url: '/', state: n },
        { url: '/t', state: null },
        { url: '/c', state: c },
        { url: '/f', state: f },
      ],
      2,
    );
    back.dirty.value = true;
    back.transitions.length = 0;
    back.history.popTo(1);
    expect(back.engine.phase).toBe('confirming');
    expect(back.confirmations).toHaveLength(1);
    expect(back.confirmations[0]).toEqual({ kind: 'history', currentUrl: '/c', targetUrl: '/t' });
    expect(back.history.goCalls).toEqual([]);
    expect(back.history.entries).toHaveLength(4);
    expect(back.history.pointer).toBe(1);
    expect(stateAt(back.history, 1).url).toBe('/c');
    expect(stateAt(back.history, 1).epoch).not.toBe(c.epoch);
    expect(back.transitions).toHaveLength(0);
    back.engine.cancel();
    expect(back.engine.current.url).toBe('/c');
    expect(stateAt(back.history, 0)).toEqual(n);
    expect(stateAt(back.history, 2)).toEqual(c);
    expect(stateAt(back.history, 3)).toEqual(f);
    expect(back.history.entries).toHaveLength(4);
    expect(back.engine.records.get(n.key)?.active).toBe(true);
    expect(back.engine.records.get(c.key)?.active).toBe(true);
    expect(back.engine.records.get(f.key)?.active).toBe(true);

    const backConsent = startedHarness();
    pushClean(backConsent, '/c');
    pushClean(backConsent, '/f');
    backConsent.dirty.value = false;
    backConsent.history.popTo(1);
    const bn = stateAt(backConsent.history, 0);
    const bc = stateAt(backConsent.history, 1);
    const bf = stateAt(backConsent.history, 2);
    backConsent.history.setStack(
      [
        { url: '/', state: bn },
        { url: '/t', state: null },
        { url: '/c', state: bc },
        { url: '/f', state: bf },
      ],
      2,
    );
    backConsent.dirty.value = true;
    backConsent.history.popTo(1);
    expect(backConsent.engine.confirm()).toBe(true);
    expect(stateAt(backConsent.history, 1)).toMatchObject({ index: 0, url: '/t' });
    expect(stateAt(backConsent.history, 1).epoch).not.toBe(bc.epoch);
    expect(stateAt(backConsent.history, 0)).toEqual(bn);
    expect(stateAt(backConsent.history, 2)).toEqual(bc);
    expect(stateAt(backConsent.history, 3)).toEqual(bf);
    expect(backConsent.history.entries).toHaveLength(4);
    expect(backConsent.transitions.at(-1)).toMatchObject({ url: '/t', cause: 'fallback' });

    const forward = startedHarness();
    pushClean(forward, '/f');
    forward.dirty.value = false;
    forward.history.popTo(0);
    const fc = stateAt(forward.history, 0);
    const ff = stateAt(forward.history, 1);
    forward.history.setStack(
      [
        { url: '/', state: fc },
        { url: '/t', state: null },
        { url: '/f', state: ff },
      ],
      0,
    );
    forward.dirty.value = true;
    forward.history.popTo(1);
    expect(forward.engine.phase).toBe('confirming');
    expect(forward.history.entries).toHaveLength(3);
    expect(stateAt(forward.history, 1).epoch).not.toBe(fc.epoch);
    expect(forward.history.goCalls).toEqual([]);
    forward.engine.cancel();
    expect(forward.engine.current.url).toBe('/');
    expect(stateAt(forward.history, 0)).toEqual(fc);
    expect(stateAt(forward.history, 1).url).toBe('/');
    expect(stateAt(forward.history, 2)).toEqual(ff);
    expect(forward.engine.records.get(fc.key)?.active).toBe(true);
    expect(forward.engine.records.get(ff.key)?.active).toBe(true);

    const forwardConsent = startedHarness();
    pushClean(forwardConsent, '/f');
    forwardConsent.dirty.value = false;
    forwardConsent.history.popTo(0);
    const ffc = stateAt(forwardConsent.history, 0);
    const fff = stateAt(forwardConsent.history, 1);
    forwardConsent.history.setStack(
      [
        { url: '/', state: ffc },
        { url: '/t', state: null },
        { url: '/f', state: fff },
      ],
      0,
    );
    forwardConsent.dirty.value = true;
    forwardConsent.history.popTo(1);
    forwardConsent.engine.confirm();
    expect(stateAt(forwardConsent.history, 0)).toEqual(ffc);
    expect(stateAt(forwardConsent.history, 1)).toMatchObject({ index: 0, url: '/t' });
    expect(stateAt(forwardConsent.history, 2)).toEqual(fff);
    expect(forwardConsent.history.entries).toHaveLength(3);
    expect(forwardConsent.transitions.at(-1)).toMatchObject({ url: '/t', cause: 'fallback' });
  });

  test('после fallback переход из C′ к соседям C и N старой эпохи снова использует fallback', () => {
    const harness = startedHarness();
    const { engine, history, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/c');
    pushClean(harness, '/f');
    dirty.value = false;
    history.popTo(1);
    const n = stateAt(history, 0);
    const c = stateAt(history, 1);
    const f = stateAt(history, 2);
    history.setStack(
      [
        { url: '/', state: n },
        { url: '/t', state: null },
        { url: '/c', state: c },
        { url: '/f', state: f },
      ],
      2,
    );
    dirty.value = true;
    history.popTo(1);
    engine.cancel();
    const copy = stateAt(history, 1);
    expect(copy.url).toBe('/c');
    transitions.length = 0;
    history.goCalls.length = 0;

    history.popTo(2);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(2);
    expect(confirmations[1]).toEqual({ kind: 'history', currentUrl: '/c', targetUrl: '/c' });
    expect(history.goCalls).toEqual([]);
    expect(engine.records.get(c.key)?.active).toBe(false);
    expect(history.entries).toHaveLength(4);
    const copyAtC = stateAt(history, 2);
    expect(copyAtC.epoch).not.toBe(copy.epoch);
    expect(copyAtC.index).toBe(0);
    expect(copyAtC.url).toBe('/c');
    expect(stateAt(history, 0)).toEqual(n);
    expect(stateAt(history, 1)).toEqual(copy);
    expect(stateAt(history, 3)).toEqual(f);
    engine.cancel();
    expect(history.entries).toHaveLength(4);

    history.popTo(0);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(3);
    expect(confirmations[2]).toEqual({ kind: 'history', currentUrl: '/c', targetUrl: '/' });
    expect(history.goCalls).toEqual([]);
    expect(engine.records.get(n.key)?.active).toBe(false);
    expect(history.entries).toHaveLength(4);
    expect(stateAt(history, 0)).toMatchObject({ index: 0, url: '/c' });
    expect(engine.current.url).toBe('/c');
    expect(history.pointer).toBe(0);
    expect(transitions).toHaveLength(0);
  });

  test('барьер: быстрые «Назад» повторяют history.go, дедлайн 250 мс не продлевается', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    pushClean(harness, '/d');
    const firstTarget = stateAt(history, 3);
    const originalHome = stateAt(history, 4);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(3);
    expect(engine.phase).toBe('restoring');
    expect(history.goCalls).toEqual([1]);
    expect(clock.count).toBe(1);
    expect(engine.pendingTarget).toEqual({ url: '/c', record: firstTarget });

    clock.advance(100);
    history.popTo(2);
    expect(history.goCalls).toEqual([1, 2]);
    expect(engine.phase).toBe('restoring');
    expect(engine.pendingTarget).toEqual({ url: '/c', record: firstTarget });
    expect(confirmations).toHaveLength(0);
    expect(clock.count).toBe(1);

    clock.advance(100);
    history.popTo(1);
    expect(history.goCalls).toEqual([1, 2, 3]);
    expect(engine.phase).toBe('restoring');
    expect(engine.pendingTarget?.url).toBe('/c');
    expect(confirmations).toHaveLength(0);
    expect(clock.count).toBe(1);

    clock.advance(RESTORE_DEADLINE_MS - 200 - 1);
    expect(engine.phase).toBe('restoring');
    expect(confirmations).toHaveLength(0);
    clock.advance(1);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/d', targetUrl: '/c' });
    expect(clock.count).toBe(0);
    expect(history.entries).toHaveLength(5);
    expect(history.pointer).toBe(1);
    const copy = stateAt(history, 1);
    expect(copy.url).toBe('/d');
    expect(copy.epoch).not.toBe(originalHome.epoch);
    expect(copy.index).toBe(0);
    expect(engine.guardHome).toEqual(copy);
    expect(engine.records.get(originalHome.key)?.active).toBe(true);
    expect(engine.records.get(firstTarget.key)?.active).toBe(true);
    expect(transitions).toHaveLength(0);
    engine.cancel();
    expect(engine.current).toEqual(copy);
    expect(confirmations).toHaveLength(1);
  });

  test('барьер: встречный «Вперёд» и лишние popstate в confirming не открывают второй диалог', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    pushClean(harness, '/d');
    const home = stateAt(history, 4);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(3);
    expect(engine.phase).toBe('restoring');
    expect(history.goCalls).toEqual([1]);

    history.popTo(4);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/d', targetUrl: '/c' });
    expect(clock.count).toBe(0);
    expect(engine.current).toEqual(home);

    clock.advance(10_000);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);

    history.popTo(1);
    expect(engine.phase).toBe('confirming');
    expect(history.goCalls).toEqual([1, 3]);
    expect(confirmations).toHaveLength(1);
    expect(engine.pendingTarget?.url).toBe('/c');
    expect(clock.count).toBe(0);

    history.entries[0] = { url: '/ghost', state: null };
    history.popTo(0);
    expect(engine.phase).toBe('confirming');
    expect(history.goCalls).toEqual([1, 3]);
    expect(confirmations).toHaveLength(1);
    expect(clock.count).toBe(0);
    expect(transitions).toHaveLength(0);
    expect(stateAt(history, 0).url).toBe('/d');
    const copy = stateAt(history, 0);
    expect(engine.guardHome).toEqual(copy);
    expect(engine.current).toEqual(copy);
    expect(history.entries).toHaveLength(5);
    expect(history.pointer).toBe(0);
    engine.cancel();
    expect(engine.phase).toBeNull();
    expect(confirmations).toHaveLength(1);
    expect(engine.current).toEqual(copy);
  });

  test('барьер: событие другой эпохи или неуправляемой записи в restoring сразу даёт fallback', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    pushClean(harness, '/d');
    dirty.value = true;

    history.popTo(3);
    expect(engine.phase).toBe('restoring');
    history.entries[1] = { url: '/ghost', state: null };
    history.popTo(1);
    expect(engine.phase).toBe('confirming');
    expect(clock.count).toBe(0);
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/d', targetUrl: '/c' });
    expect(engine.pendingTarget?.url).toBe('/c');
    expect(stateAt(history, 1).url).toBe('/d');
    expect(history.goCalls).toEqual([1]);
    expect(history.entries).toHaveLength(5);

    const otherEpoch = startedHarness();
    pushClean(otherEpoch, '/a');
    pushClean(otherEpoch, '/b');
    pushClean(otherEpoch, '/c');
    pushClean(otherEpoch, '/d');
    otherEpoch.dirty.value = false;
    otherEpoch.history.popTo(1);
    otherEpoch.engine.replace('/a-fork', { newEpoch: true });
    otherEpoch.engine.push('/e');
    const oldNeighbor = stateAt(otherEpoch.history, 0);
    const sameEpochTarget = stateAt(otherEpoch.history, 1);
    const home = stateAt(otherEpoch.history, 2);
    otherEpoch.history.setStack(
      [
        { url: '/', state: oldNeighbor },
        { url: '/a-fork', state: sameEpochTarget },
        { url: '/e', state: home },
      ],
      2,
    );
    otherEpoch.dirty.value = true;
    otherEpoch.confirmations.length = 0;
    otherEpoch.history.popTo(1);
    expect(otherEpoch.engine.phase).toBe('restoring');
    expect(otherEpoch.history.goCalls).toEqual([1]);
    otherEpoch.history.popTo(0);
    expect(otherEpoch.engine.phase).toBe('confirming');
    expect(otherEpoch.clock.count).toBe(0);
    expect(otherEpoch.confirmations).toHaveLength(1);
    expect(otherEpoch.confirmations[0]).toEqual({
      kind: 'history',
      currentUrl: '/e',
      targetUrl: '/a-fork',
    });
    expect(otherEpoch.engine.pendingTarget?.url).toBe('/a-fork');
    expect(otherEpoch.engine.records.get(oldNeighbor.key)?.active).toBe(false);
    expect(otherEpoch.history.entries).toHaveLength(3);
    expect(stateAt(otherEpoch.history, 0).url).toBe('/e');
  });

  test('таймаут restoring заменяет фактическую позицию и поздние события обрабатывает без дедлайна', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    pushClean(harness, '/d');
    const target = stateAt(history, 3);
    const home = stateAt(history, 4);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(3);
    expect(engine.phase).toBe('restoring');
    clock.advance(RESTORE_DEADLINE_MS);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toEqual({ kind: 'history', currentUrl: '/d', targetUrl: '/c' });
    expect(clock.count).toBe(0);
    expect(engine.records.get(target.key)?.active).toBe(false);
    expect(stateAt(history, 3).url).toBe('/d');
    expect(stateAt(history, 3).epoch).not.toBe(home.epoch);
    const copy = stateAt(history, 3);
    expect(engine.guardHome).toEqual(copy);
    expect(engine.current).toEqual(copy);
    expect(engine.pendingTarget?.record).toEqual(target);
    expect(transitions).toHaveLength(0);

    history.popTo(4);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(clock.count).toBe(0);
    expect(engine.records.get(home.key)?.active).toBe(false);
    expect(stateAt(history, 4).url).toBe('/d');
    const secondCopy = stateAt(history, 4);
    expect(secondCopy.epoch).not.toBe(copy.epoch);
    expect(secondCopy.index).toBe(0);
    expect(engine.guardHome).toEqual(secondCopy);
    expect(engine.current).toEqual(secondCopy);
    expect(history.entries).toHaveLength(5);
    expect(engine.pendingTarget?.url).toBe('/c');
    expect(transitions).toHaveLength(0);
  });

  test('запоздалый popstate после отмены поглощается по токену и не открывает диалог', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    const home = stateAt(history, 3);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(2);
    expect(engine.phase).toBe('restoring');
    history.completeNextGo();
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);

    history.popTo(1);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(history.goCalls).toEqual([1, 2]);
    expect(clock.count).toBe(0);

    expect(engine.cancel()).toBe(true);
    expect(engine.phase).toBeNull();
    const cancelledCopy = stateAt(history, 1);
    expect(cancelledCopy.url).toBe('/c');
    expect(cancelledCopy.epoch).not.toBe(home.epoch);
    expect(engine.current).toEqual(cancelledCopy);
    expect(confirmations).toHaveLength(1);
    expect(history.entries).toHaveLength(4);

    history.popTo(3);
    expect(stateAt(history, 3).url).toBe('/c');
    const lateCopy = stateAt(history, 3);
    expect(lateCopy.epoch).not.toBe(cancelledCopy.epoch);
    expect(lateCopy.index).toBe(0);
    expect(engine.current).toEqual(lateCopy);
    expect(engine.records.get(home.key)?.active).toBe(false);
    expect(engine.records.get(cancelledCopy.key)?.active).toBe(true);
    expect(engine.records.get(stateAt(history, 2).key)?.active).toBe(true);
    expect(confirmations).toHaveLength(1);
    expect(transitions).toHaveLength(0);
    expect(history.entries).toHaveLength(4);
    expect(entryAt(history, 0).url).toBe('/');
    expect(entryAt(history, 2).url).toBe('/b');

    history.popTo(2);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(2);
    expect(confirmations[1]).toEqual({ kind: 'history', currentUrl: '/c', targetUrl: '/b' });
    expect(history.entries).toHaveLength(4);
  });

  test('запоздалый popstate после согласия оставляет целевой экран и не запускает старую цель', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    const home = stateAt(history, 3);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(2);
    history.completeNextGo();
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);

    history.popTo(1);
    expect(history.goCalls).toEqual([1, 2]);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(clock.count).toBe(0);

    expect(engine.confirm()).toBe(true);
    expect(engine.phase).toBeNull();
    const targetPrime = stateAt(history, 1);
    expect(targetPrime.url).toBe('/b');
    expect(targetPrime.index).toBe(0);
    expect(targetPrime.epoch).not.toBe(home.epoch);
    expect(engine.current).toEqual(targetPrime);
    expect(transitions).toEqual([{ url: '/b', state: targetPrime, cause: 'fallback' }]);
    expect(confirmations).toHaveLength(1);
    expect(history.entries).toHaveLength(4);

    history.popTo(3);
    const lateCopy = stateAt(history, 3);
    expect(lateCopy.url).toBe('/b');
    expect(lateCopy.index).toBe(0);
    expect(lateCopy.epoch).not.toBe(targetPrime.epoch);
    expect(engine.current).toEqual(lateCopy);
    expect(engine.records.get(home.key)?.active).toBe(false);
    expect(engine.records.get(targetPrime.key)?.active).toBe(true);
    expect(engine.records.get(stateAt(history, 2).key)?.active).toBe(true);
    expect(confirmations).toHaveLength(1);
    expect(transitions).toHaveLength(1);
    expect(history.entries).toHaveLength(4);
    expect(entryAt(history, 0).url).toBe('/');
    expect(entryAt(history, 2).url).toBe('/b');

    history.popTo(0);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(2);
    expect(confirmations[1]).toEqual({ kind: 'history', currentUrl: '/b', targetUrl: '/' });
    expect(history.entries).toHaveLength(4);
  });

  test('разрешённый переход после согласия при промахе завершается fallbackом T′', () => {
    const harness = startedHarness();
    const { engine, history, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    pushClean(harness, '/c');
    pushClean(harness, '/d');
    const home = stateAt(history, 4);
    const target = stateAt(history, 3);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(3);
    history.completeNextGo();
    expect(engine.phase).toBe('confirming');
    expect(engine.confirm()).toBe(true);
    expect(history.goCalls).toEqual([1, -1]);
    expect(engine.phase).toBeNull();

    history.popTo(2);
    const missed = stateAt(history, 2);
    expect(missed.url).toBe('/c');
    expect(missed.epoch).not.toBe(target.epoch);
    expect(missed.index).toBe(0);
    expect(engine.current).toEqual(missed);
    expect(transitions).toEqual([{ url: '/c', state: missed, cause: 'fallback' }]);
    expect(confirmations).toHaveLength(1);
    expect(stateAt(history, 3)).toEqual(target);
    expect(stateAt(history, 4)).toEqual(home);
    expect(history.entries).toHaveLength(5);
  });

  test('SPA-переходы push и replace проверяются, блокируются в guard и не меняют адрес до ответа', () => {
    const harness = startedHarness();
    const { engine, history, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    expect(history.entries).toHaveLength(3);
    dirty.value = true;

    engine.push('/c');
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toEqual({
      kind: 'navigation',
      action: 'push',
      currentUrl: '/b',
      targetUrl: '/c',
    });
    expect(history.entries).toHaveLength(3);
    expect(engine.current.url).toBe('/b');
    expect(transitions.filter((item) => item.url === '/c')).toHaveLength(0);

    engine.push('/d');
    expect(confirmations).toHaveLength(1);
    expect(engine.cancel()).toBe(true);
    expect(confirmations).toHaveLength(1);
    expect(engine.cancel()).toBe(false);
    expect(history.entries).toHaveLength(3);

    engine.push('/c');
    expect(confirmations).toHaveLength(2);
    expect(engine.confirm()).toBe(true);
    expect(history.entries).toHaveLength(4);
    expect(engine.current).toMatchObject({ epoch: 1, index: 3, key: 'k4', url: '/c' });
    expect(transitions.at(-1)).toMatchObject({ url: '/c', cause: 'push' });

    const keyBefore = engine.current.key;
    engine.replace('/c?y=2');
    expect(confirmations).toHaveLength(3);
    expect(confirmations[2]).toEqual({
      kind: 'navigation',
      action: 'replace',
      currentUrl: '/c',
      targetUrl: '/c?y=2',
    });
    expect(stateAt(history, 3).url).toBe('/c');
    expect(engine.cancel()).toBe(true);
    expect(stateAt(history, 3).url).toBe('/c');

    engine.replace('/c?y=2');
    expect(engine.confirm()).toBe(true);
    expect(history.entries).toHaveLength(4);
    const replaced = stateAt(history, 3);
    expect(replaced).toMatchObject({ epoch: 1, index: 3, key: keyBefore, url: '/c?y=2' });
    expect(engine.records.get(keyBefore)?.url).toBe('/c?y=2');
    expect(transitions.at(-1)?.cause).toBe('replace');

    engine.replace('/c?z=3', { newEpoch: true, guard: false });
    const epochReplaced = stateAt(history, 3);
    expect(epochReplaced.epoch).not.toBe(replaced.epoch);
    expect(epochReplaced.index).toBe(0);
    expect(epochReplaced.url).toBe('/c?z=3');
    expect(engine.records.get(keyBefore)?.active).toBe(false);

    const guarded = startedHarness();
    pushClean(guarded, '/a');
    pushClean(guarded, '/b');
    guarded.dirty.value = true;
    guarded.history.popTo(1);
    expect(guarded.engine.phase).toBe('restoring');
    guarded.engine.push('/blocked');
    guarded.engine.replace('/blocked-replace');
    expect(guarded.confirmations).toHaveLength(0);
    expect(guarded.history.entries).toHaveLength(3);
    expect(guarded.history.goCalls).toEqual([1]);
    guarded.history.completeNextGo();
    expect(guarded.engine.phase).toBe('confirming');
    expect(guarded.confirmations).toHaveLength(1);
    guarded.engine.push('/blocked');
    guarded.engine.replace('/blocked-replace');
    expect(guarded.confirmations).toHaveLength(1);
    expect(guarded.history.entries).toHaveLength(3);
    guarded.engine.cancel();
    expect(guarded.engine.phase).toBeNull();
  });

  test('синхронный history.go проходит подтверждение без зацикливания', () => {
    const harness = startedHarness({ autoGo: true });
    const { engine, history, clock, dirty, confirmations, transitions } = harness;
    pushClean(harness, '/a');
    pushClean(harness, '/b');
    const home = stateAt(history, 2);
    const target = stateAt(history, 1);
    dirty.value = true;
    transitions.length = 0;

    history.popTo(1);
    expect(engine.phase).toBe('confirming');
    expect(confirmations).toHaveLength(1);
    expect(clock.count).toBe(0);
    expect(engine.current).toEqual(home);
    expect(history.goCalls).toEqual([1]);

    engine.confirm();
    expect(engine.phase).toBeNull();
    expect(engine.current).toEqual(target);
    expect(history.goCalls).toEqual([1, -1]);
    expect(history.entries).toHaveLength(3);
    expect(transitions).toEqual([{ url: '/a', state: target, cause: 'confirm' }]);
  });

  test('beforeunload-признак зависит только от несохранённых изменений', () => {
    expect(needsBeforeUnload(true)).toBe(true);
    expect(needsBeforeUnload(false)).toBe(false);

    let prevented = 0;
    const event: BeforeUnloadEventLike = {
      preventDefault: () => {
        prevented += 1;
      },
      returnValue: 'initial',
    };

    expect(handleBeforeUnload(event, false)).toBe(false);
    expect(prevented).toBe(0);
    expect(event.returnValue).toBe('initial');

    expect(handleBeforeUnload(event, true)).toBe(true);
    expect(prevented).toBe(1);
    expect(event.returnValue).toBe('');
  });

  test('dispose снимает таймер и подписку, после чего движок не реагирует на события', () => {
    const harness = startedHarness();
    const { engine, history, clock, dirty } = harness;
    pushClean(harness, '/a');
    dirty.value = true;
    history.popTo(0);
    expect(engine.phase).toBe('restoring');
    expect(clock.count).toBe(1);
    expect(history.listeners.size).toBe(1);
    const stackBefore = history.entries.map((entry) => ({ url: entry.url, state: entry.state }));

    engine.dispose();
    expect(clock.count).toBe(0);
    expect(history.listeners.size).toBe(0);
    expect(engine.phase).toBeNull();
    engine.dispose();
    engine.push('/ignored');
    engine.replace('/ignored');
    expect(engine.confirm()).toBe(false);
    expect(engine.cancel()).toBe(false);
    expect(history.entries).toEqual(stackBefore);
    expect(history.pointer).toBe(0);
  });
});
