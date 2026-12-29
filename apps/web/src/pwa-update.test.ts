import { describe, expect, test } from 'vitest';
import swSource from '../sw.js?raw';
import {
  ACTIVE_WAIT_TIMEOUT_MS,
  ACTIVATION_REPLY_TIMEOUT_MS,
  CLEANUP_REPLY_TIMEOUT_MS,
  PWA_ACTIVATE_MESSAGE,
  PWA_ACTIVATE_RESULT_MESSAGE,
  PWA_CLEANUP_MESSAGE,
  PWA_CLEANUP_RESULT_MESSAGE,
  PWA_UPDATE_MARKER_KEY,
  PWA_UPDATE_PROTOCOL,
  clearAttemptMarker,
  createPwaUpdater,
  readAttemptMarker,
  writeAttemptMarker,
  type PwaEventTargetLike,
  type PwaRegistrationLike,
  type PwaServiceWorkerLike,
  type PwaSessionStorage,
  type PwaTimerApi,
  type PwaUpdatePhase,
  type PwaVersionCheck,
  type PwaWorkerLike,
} from './pwa-update';

async function flush(times = 40): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

class ManualTimers implements PwaTimerApi {
  private value = 0;
  private sequence = 0;
  private entries = new Map<number, { due: number; callback: () => void }>();

  readonly setTimeout = (callback: () => void, delayMs: number): number => {
    const id = (this.sequence += 1);
    this.entries.set(id, { due: this.value + Math.max(0, delayMs), callback });
    return id;
  };

  readonly clearTimeout = (handle: unknown): void => {
    this.entries.delete(handle as number);
  };

  readonly now = (): number => this.value;

  get pending(): number {
    return this.entries.size;
  }

  async advance(ms: number): Promise<void> {
    const target = this.value + ms;
    for (;;) {
      let bestId = 0;
      let best: { due: number; callback: () => void } | null = null;
      for (const [id, entry] of this.entries) {
        if (entry.due > target) continue;
        if (!best || entry.due < best.due || (entry.due === best.due && id < bestId)) {
          best = entry;
          bestId = id;
        }
      }
      if (!best) break;
      this.value = Math.max(this.value, best.due);
      this.entries.delete(bestId);
      best.callback();
      await flush();
    }
    this.value = target;
    await flush();
  }
}

class Listeners {
  private readonly map = new Map<string, Set<(event: unknown) => void>>();

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.map.get(type);
    if (!set) {
      set = new Set();
      this.map.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.map.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.map.get(type)?.size ?? 0;
  }

  emit(type: string, event: unknown): void {
    for (const listener of [...(this.map.get(type) ?? [])]) listener(event);
  }
}

class FakeWorker extends Listeners implements PwaWorkerLike {
  state: string;
  readonly messages: Record<string, unknown>[] = [];
  onPost: ((message: Record<string, unknown>, worker: FakeWorker) => void) | null = null;

  constructor(state = 'installing') {
    super();
    this.state = state;
  }

  postMessage(message: unknown): void {
    const data = message as Record<string, unknown>;
    this.messages.push(data);
    this.onPost?.(data, this);
  }

  setState(state: string): void {
    this.state = state;
    this.emit('statechange', {});
  }
}

class FakeContainer extends Listeners implements PwaServiceWorkerLike {
  controller: FakeWorker | null = null;

  deliver(data: Record<string, unknown>): void {
    this.emit('message', { data });
  }

  changeController(): void {
    this.emit('controllerchange', {});
  }
}

class FakeRegistration implements PwaRegistrationLike {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  updateCalls = 0;
  updateImpl: (() => Promise<void> | void) | null = null;

  async update(): Promise<void> {
    this.updateCalls += 1;
    if (this.updateImpl) await this.updateImpl();
  }
}

class FakeBeforeUnload extends Listeners implements PwaEventTargetLike {
  firePrevented(): void {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    event.preventDefault();
    this.emit('beforeunload', event);
  }

  fireAllowed(): void {
    this.emit('beforeunload', { defaultPrevented: false });
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: PwaSessionStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
  return { storage, data };
}

function throwingStorage(): PwaSessionStorage {
  return {
    getItem: () => {
      throw new Error('Storage disabled');
    },
    setItem: () => {
      throw new Error('Storage disabled');
    },
    removeItem: () => {
      throw new Error('Storage disabled');
    },
  };
}

interface HarnessOptions {
  currentVersion?: string;
  currentBuild?: string;
  serviceWorker?: PwaServiceWorkerLike | null;
  registration?: PwaRegistrationLike | null;
  storage?: PwaSessionStorage | null;
  checkVersion?: PwaVersionCheck;
  confirmDirty?: () => boolean | Promise<boolean>;
  isOnline?: () => boolean;
  timers?: ManualTimers;
}

function createHarness(options: HarnessOptions = {}) {
  const timers = options.timers ?? new ManualTimers();
  const container = new FakeContainer();
  const registration = new FakeRegistration();
  const storageState = options.storage === undefined ? memoryStorage() : null;
  const storage = options.storage === undefined ? storageState!.storage : options.storage;
  const beforeUnload = new FakeBeforeUnload();
  const reloadCalls: number[] = [];
  const phases: PwaUpdatePhase[] = [];
  let requestSequence = 0;
  let guardCalls = 0;
  let checkCalls = 0;
  const currentVersion = options.currentVersion ?? '1.0.0';
  const currentBuild = options.currentBuild ?? 'build-new';
  const versionCheck = options.checkVersion ?? (() => ({ fresh: true, serverVersion: currentVersion }));
  const guard = options.confirmDirty ?? (() => true);
  const updater = createPwaUpdater({
    currentVersion,
    currentBuild,
    serviceWorker: options.serviceWorker === undefined ? container : options.serviceWorker,
    registration: options.registration === undefined ? registration : options.registration,
    sessionStorage: storage,
    checkVersion: async () => {
      checkCalls += 1;
      return await versionCheck();
    },
    confirmDirty: async () => {
      guardCalls += 1;
      return await guard();
    },
    reload: () => {
      reloadCalls.push(1);
    },
    isOnline: options.isOnline ?? (() => true),
    beforeUnloadTarget: beforeUnload,
    timers,
    createRequestId: () => {
      requestSequence += 1;
      return `req-${requestSequence}`;
    },
  });
  updater.subscribe((snapshot) => {
    if (phases[phases.length - 1] !== snapshot.phase) phases.push(snapshot.phase);
  });
  return {
    updater,
    container,
    registration,
    storage,
    storageState,
    beforeUnload,
    timers,
    reloadCalls,
    phases,
    get guardCalls() {
      return guardCalls;
    },
    get checkCalls() {
      return checkCalls;
    },
  };
}

function activationRequest(worker: FakeWorker): Record<string, unknown> {
  const messages = worker.messages.filter((message) => message.type === PWA_ACTIVATE_MESSAGE);
  expect(messages).toHaveLength(1);
  return messages[0]!;
}

function delayResult() {
  let resolve!: (value: { fresh: boolean; serverVersion?: string }) => void;
  const promise = new Promise<{ fresh: boolean; serverVersion?: string }>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function beginWaitingUpdate(harness: ReturnType<typeof createHarness>, target = '2.0.0') {
  const worker = new FakeWorker('installed');
  harness.registration.waiting = worker;
  const pending = harness.updater.startUpdate(target);
  await flush();
  return { worker, pending };
}

describe('PwaUpdaterController: activate protocol and reload', () => {
  test('uses waiting worker, sends versioned activate, reloads once on controllerchange', async () => {
    const harness = createHarness();
    const worker = new FakeWorker('installed');
    harness.registration.waiting = worker;
    const pending = harness.updater.startUpdate('2.0.0');
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('requesting-activation');
    expect(harness.phases).toContain('preparing');
    expect(harness.phases).toContain('waiting');
    expect(harness.guardCalls).toBe(2);
    const request = activationRequest(worker);
    expect(request).toEqual({
      type: PWA_ACTIVATE_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: 'req-1',
      buildId: 'build-new',
    });
    expect(harness.container.listenerCount('message')).toBe(1);
    expect(harness.container.listenerCount('controllerchange')).toBe(1);

    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: true,
    });
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('reloading');
    expect(harness.reloadCalls).toHaveLength(0);
    expect(harness.timers.pending).toBe(0);
    expect(harness.container.listenerCount('message')).toBe(0);
    expect(await pending).toMatchObject({ phase: 'reloading' });

    harness.container.changeController();
    harness.container.changeController();
    await flush();
    expect(harness.reloadCalls).toHaveLength(1);
    expect(harness.container.listenerCount('controllerchange')).toBe(0);
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '2.0.0' });
    expect(harness.beforeUnload.listenerCount('beforeunload')).toBe(1);
  });

  test.each([
    ['clients-open', 'needs-close'],
    ['check-failed', 'refused'],
    ['unsupported', 'needs-close'],
  ] as const)('maps %s refusal to %s and removes listeners', async (reason, phase) => {
    const harness = createHarness();
    const { worker, pending } = await beginWaitingUpdate(harness);
    const request = activationRequest(worker);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: false,
      reason,
    });
    await flush();
    const snapshot = await pending;
    expect(snapshot.phase).toBe(phase);
    expect(snapshot.reason).toBe(reason);
    expect(snapshot.canRetry).toBe(true);
    expect(harness.reloadCalls).toHaveLength(0);
    expect(harness.timers.pending).toBe(0);
    expect(harness.container.listenerCount('message')).toBe(0);
    expect(harness.container.listenerCount('controllerchange')).toBe(0);
    expect(harness.beforeUnload.listenerCount('beforeunload')).toBe(0);
  });

  test('mismatched result protocol is treated as unsupported refusal', async () => {
    const harness = createHarness();
    const { worker, pending } = await beginWaitingUpdate(harness);
    const request = activationRequest(worker);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: 2,
      requestId: request.requestId,
      ok: true,
    });
    await flush();
    expect((await pending).phase).toBe('needs-close');
    expect(harness.updater.getSnapshot().reason).toBe('unsupported');
    expect(harness.reloadCalls).toHaveLength(0);
  });

  test('waiting worker without protocol does not cause ordinary reload after 5s timeout', async () => {
    const harness = createHarness();
    const { worker, pending } = await beginWaitingUpdate(harness);
    expect(activationRequest(worker)).toBeTruthy();
    await harness.timers.advance(4999);
    expect(harness.updater.getSnapshot().phase).toBe('requesting-activation');
    await harness.timers.advance(1);
    const snapshot = await pending;
    expect(snapshot.phase).toBe('needs-close');
    expect(snapshot.reason).toBe('activation-timeout');
    expect(snapshot.canRetry).toBe(true);
    expect(harness.reloadCalls).toHaveLength(0);
    expect(harness.registration.updateCalls).toBe(0);
    expect(harness.timers.pending).toBe(0);
    expect(harness.container.listenerCount('message')).toBe(0);
    expect(harness.container.listenerCount('controllerchange')).toBe(0);
  });

  test('controllerchange before activate-result reloads once and ignores late result', async () => {
    const harness = createHarness();
    const { worker, pending } = await beginWaitingUpdate(harness);
    const request = activationRequest(worker);
    harness.container.changeController();
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('reloading');
    expect(harness.reloadCalls).toHaveLength(1);
    expect(await pending).toMatchObject({ phase: 'reloading' });
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: true,
    });
    harness.container.changeController();
    await flush();
    expect(harness.reloadCalls).toHaveLength(1);
    expect(harness.timers.pending).toBe(0);
  });

  test('beforeunload cancellation requires explicit retry and keeps marker', async () => {
    const harness = createHarness();
    const { worker } = await beginWaitingUpdate(harness);
    const request = activationRequest(worker);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: true,
    });
    await flush();
    harness.container.changeController();
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('reloading');
    expect(harness.reloadCalls).toHaveLength(1);

    harness.beforeUnload.firePrevented();
    await harness.timers.advance(0);
    const snapshot = harness.updater.getSnapshot();
    expect(snapshot.phase).toBe('failed');
    expect(snapshot.reason).toBe('unload-cancelled');
    expect(snapshot.canRetry).toBe(true);
    expect(harness.reloadCalls).toHaveLength(1);
    expect(harness.beforeUnload.listenerCount('beforeunload')).toBe(0);
    expect(harness.timers.pending).toBe(0);
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '2.0.0' });
  });

  test('unprevented beforeunload does not cancel reloading', async () => {
    const harness = createHarness();
    const { worker } = await beginWaitingUpdate(harness);
    const request = activationRequest(worker);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: true,
    });
    await flush();
    harness.container.changeController();
    harness.beforeUnload.fireAllowed();
    await harness.timers.advance(0);
    expect(harness.updater.getSnapshot().phase).toBe('reloading');
  });
});

describe('PwaUpdaterController: guards, installing and timers', () => {
  test('guard before start keeps state and does not start attempt when user stays', async () => {
    const harness = createHarness({
      storage: memoryStorage({ [PWA_UPDATE_MARKER_KEY]: JSON.stringify({ targetVersion: '1.5.0' }) }).storage,
      confirmDirty: () => false,
    });
    const snapshot = await harness.updater.startUpdate('2.0.0');
    expect(snapshot.phase).toBe('idle');
    expect(snapshot.targetVersion).toBeNull();
    expect(harness.phases).toEqual(['preparing', 'idle']);
    expect(harness.guardCalls).toBe(1);
    expect(harness.registration.updateCalls).toBe(0);
    expect(harness.reloadCalls).toHaveLength(0);
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '1.5.0' });
  });

  test('guard before activation stops message and reload and stops active timer', async () => {
    const worker = new FakeWorker('installed');
    let call = 0;
    const harnessWithDeferred = createHarness({
      confirmDirty: () => {
        call += 1;
        return call === 1;
      },
    });
    harnessWithDeferred.registration.waiting = worker;
    const pending = harnessWithDeferred.updater.startUpdate('2.0.0');
    await flush();
    expect(harnessWithDeferred.updater.getSnapshot().phase).toBe('waiting');
    expect(worker.messages).toHaveLength(0);
    expect(harnessWithDeferred.timers.pending).toBe(0);
    expect(harnessWithDeferred.reloadCalls).toHaveLength(0);
    expect(await pending).toMatchObject({ phase: 'waiting' });
    expect(harnessWithDeferred.updater.getSnapshot().reason).toBeNull();
  });

  test('guard before ordinary reload stops reload and marker when user stays', async () => {
    let call = 0;
    const harness = createHarness({
      serviceWorker: null,
      confirmDirty: () => {
        call += 1;
        return call === 1;
      },
    });
    const snapshot = await harness.updater.startUpdate('2.0.0');
    expect(snapshot.phase).toBe('preparing');
    expect(harness.reloadCalls).toHaveLength(0);
    expect(harness.timers.pending).toBe(0);
    expect(readAttemptMarker(harness.storage)).toBeNull();
    expect(harness.guardCalls).toBe(2);
  });

  test('ordinary reload works without service worker, writes marker and guards twice', async () => {
    const harness = createHarness({ serviceWorker: null });
    const snapshot = await harness.updater.startUpdate('2.0.0');
    expect(snapshot.phase).toBe('reloading');
    expect(harness.phases).toEqual(['preparing', 'reloading']);
    expect(harness.guardCalls).toBe(2);
    expect(harness.reloadCalls).toHaveLength(1);
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '2.0.0' });
    expect(harness.timers.pending).toBe(0);
  });

  test('ordinary reload works without registration and after registration.update finds no worker', async () => {
    const noRegistration = createHarness({ registration: null });
    expect((await noRegistration.updater.startUpdate('2.0.0')).phase).toBe('reloading');
    expect(noRegistration.reloadCalls).toHaveLength(1);

    const emptyRegistration = createHarness();
    const snapshot = await emptyRegistration.updater.startUpdate('2.0.0');
    expect(snapshot.phase).toBe('reloading');
    expect(emptyRegistration.registration.updateCalls).toBe(1);
    expect(emptyRegistration.reloadCalls).toHaveLength(1);
    expect(readAttemptMarker(emptyRegistration.storage)).toEqual({ targetVersion: '2.0.0' });
  });

  test('offline ordinary reload fails without reload and allows retry', async () => {
    const harness = createHarness({ serviceWorker: null, isOnline: () => false });
    const snapshot = await harness.updater.startUpdate('2.0.0');
    expect(snapshot.phase).toBe('failed');
    expect(snapshot.reason).toBe('offline');
    expect(snapshot.canRetry).toBe(true);
    expect(harness.reloadCalls).toHaveLength(0);
    expect(harness.guardCalls).toBe(1);
    expect(harness.timers.pending).toBe(0);
  });

  test('waits for installing worker, then activates waiting worker', async () => {
    const harness = createHarness();
    const worker = new FakeWorker('installing');
    harness.registration.installing = worker;
    const pending = harness.updater.startUpdate('2.0.0');
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('installing');
    harness.registration.installing = null;
    harness.registration.waiting = worker;
    worker.setState('installed');
    await flush();
    expect(harness.phases).toContain('installing');
    expect(harness.phases).toContain('waiting');
    expect(harness.updater.getSnapshot().phase).toBe('requesting-activation');
    const request = activationRequest(worker);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: true,
    });
    await flush();
    expect((await pending).phase).toBe('reloading');
    harness.container.changeController();
    expect(harness.reloadCalls).toHaveLength(1);
  });

  test('total active wait timeout is 30 seconds across installing', async () => {
    const harness = createHarness();
    harness.registration.installing = new FakeWorker('installing');
    const pending = harness.updater.startUpdate('2.0.0');
    await flush();
    await harness.timers.advance(ACTIVE_WAIT_TIMEOUT_MS - 1);
    expect(harness.updater.getSnapshot().phase).toBe('installing');
    await harness.timers.advance(1);
    const snapshot = await pending;
    expect(snapshot.phase).toBe('failed');
    expect(snapshot.reason).toBe('active-timeout');
    expect(snapshot.canRetry).toBe(true);
    expect(harness.reloadCalls).toHaveLength(0);
    expect(harness.timers.pending).toBe(0);
  });

  test('user decision during guard pauses active wait timer', async () => {
    let releaseGuard!: (value: boolean) => void;
    let calls = 0;
    const harness = createHarness({
      confirmDirty: () => {
        calls += 1;
        if (calls === 1) return true;
        return new Promise<boolean>((resolve) => {
          releaseGuard = resolve;
        });
      },
    });
    const worker = new FakeWorker('installed');
    harness.registration.waiting = worker;
    const pending = harness.updater.startUpdate('2.0.0');
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('waiting');
    await harness.timers.advance(ACTIVE_WAIT_TIMEOUT_MS * 2);
    expect(harness.updater.getSnapshot().phase).toBe('waiting');
    expect(harness.timers.pending).toBe(0);
    releaseGuard(true);
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('requesting-activation');
    expect(activationRequest(worker)).toBeTruthy();
    await harness.timers.advance(ACTIVATION_REPLY_TIMEOUT_MS);
    expect((await pending).phase).toBe('needs-close');
  });

  test('install failure and network failure map to failed and allow retry', async () => {
    const redundantHarness = createHarness();
    const redundantWorker = new FakeWorker('installing');
    redundantHarness.registration.installing = redundantWorker;
    const redundantPending = redundantHarness.updater.startUpdate('2.0.0');
    await flush();
    redundantWorker.setState('redundant');
    const redundant = await redundantPending;
    expect(redundant.phase).toBe('failed');
    expect(redundant.reason).toBe('install-failed');
    expect(redundant.canRetry).toBe(true);
    expect(redundantHarness.timers.pending).toBe(0);

    const networkHarness = createHarness();
    networkHarness.registration.updateImpl = () => Promise.reject(new Error('network'));
    const network = await networkHarness.updater.startUpdate('2.0.0');
    expect(network.phase).toBe('failed');
    expect(network.reason).toBe('network');
    expect(network.canRetry).toBe(true);
    expect(networkHarness.reloadCalls).toHaveLength(0);

    const offlineHarness = createHarness({ isOnline: () => false });
    offlineHarness.registration.updateImpl = () => Promise.reject(new Error('network'));
    const offline = await offlineHarness.updater.startUpdate('2.0.0');
    expect(offline.phase).toBe('failed');
    expect(offline.reason).toBe('offline');
  });

  test('explicit retry starts clean cycle with new requestId', async () => {
    const harness = createHarness();
    const worker = new FakeWorker('installed');
    harness.registration.waiting = worker;
    const first = harness.updater.startUpdate('2.0.0');
    await flush();
    const firstRequest = activationRequest(worker);
    await harness.timers.advance(ACTIVATION_REPLY_TIMEOUT_MS);
    expect((await first).phase).toBe('needs-close');
    expect(harness.updater.getSnapshot().canRetry).toBe(true);
    worker.messages.length = 0;

    const retry = harness.updater.retry();
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('requesting-activation');
    expect(harness.updater.getSnapshot().reason).toBeNull();
    const secondRequest = activationRequest(worker);
    expect(secondRequest.requestId).not.toBe(firstRequest.requestId);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: secondRequest.requestId,
      ok: true,
    });
    await flush();
    expect((await retry).phase).toBe('reloading');
    harness.container.changeController();
    expect(harness.reloadCalls).toHaveLength(1);
  });

  test('rejects repeated start while attempt is active', async () => {
    const harness = createHarness();
    const worker = new FakeWorker('installed');
    harness.registration.waiting = worker;
    const first = harness.updater.startUpdate('2.0.0');
    await flush();
    const duplicate = await harness.updater.startUpdate('3.0.0');
    expect(duplicate.targetVersion).toBe('2.0.0');
    expect(worker.messages.filter((message) => message.type === PWA_ACTIVATE_MESSAGE)).toHaveLength(1);
    const request = activationRequest(worker);
    harness.container.deliver({
      type: PWA_ACTIVATE_RESULT_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId: request.requestId,
      ok: false,
      reason: 'check-failed',
    });
    await flush();
    await first;
  });
});

describe('PwaUpdaterController: post-reload confirmation, cleanup and marker', () => {
  function autoCleanup(container: FakeContainer, options: { ok?: boolean; reason?: string } = {}) {
    const replies: Record<string, unknown>[] = [];
    const worker = new FakeWorker('activated');
    worker.onPost = (message) => {
      if (message.type !== PWA_CLEANUP_MESSAGE) return;
      replies.push(message);
      const payload: Record<string, unknown> = {
        type: PWA_CLEANUP_RESULT_MESSAGE,
        protocol: PWA_UPDATE_PROTOCOL,
        requestId: message.requestId,
        ok: options.ok ?? true,
      };
      if (!(options.ok ?? true)) payload.reason = options.reason ?? 'clients-open';
      container.deliver(payload);
    };
    container.controller = worker;
    return { worker, replies };
  }

  function markerStorage(targetVersion = '2.0.0') {
    return memoryStorage({ [PWA_UPDATE_MARKER_KEY]: JSON.stringify({ targetVersion }) });
  }

  test('local confirmation sends cleanup before API and removes marker on API match', async () => {
    const container = new FakeContainer();
    const storage = markerStorage().storage;
    const deferred = delayResult();
    const harness = createHarness({
      currentVersion: '2.0.0',
      currentBuild: 'build-2',
      storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => deferred.promise,
    });
    const worker = new FakeWorker('activated');
    const cleanupReplies: Record<string, unknown>[] = [];
    worker.onPost = (message) => {
      if (message.type !== PWA_CLEANUP_MESSAGE) return;
      cleanupReplies.push(message);
      container.deliver({
        type: PWA_CLEANUP_RESULT_MESSAGE,
        protocol: PWA_UPDATE_PROTOCOL,
        requestId: message.requestId,
        ok: true,
      });
    };
    container.controller = worker;
    const pending = harness.updater.reconcileAfterReload();
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('verifying');
    expect(cleanupReplies).toHaveLength(1);
    expect(cleanupReplies[0]).toMatchObject({
      type: PWA_CLEANUP_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      buildId: 'build-2',
    });
    expect(harness.updater.getSnapshot().cleanup).toBe('cleaned');
    expect(harness.checkCalls).toBe(1);

    deferred.resolve({ fresh: true, serverVersion: '2.0.0' });
    const snapshot = await pending;
    expect(snapshot.phase).toBe('updated');
    expect(snapshot.serverVersion).toBe('2.0.0');
    expect(snapshot.reason).toBeNull();
    expect(readAttemptMarker(harness.storage)).toBeNull();
    expect(harness.reloadCalls).toHaveLength(0);
  });

  test('cleanup runs after local confirmation even when API is unavailable and marker is kept', async () => {
    const container = new FakeContainer();
    const { replies } = autoCleanup(container);
    const storage = markerStorage('2.0.0').storage;
    const harness = createHarness({
      currentVersion: '2.0.0',
      storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => Promise.reject(new Error('offline')),
    });
    const snapshot = await harness.updater.reconcileAfterReload();
    await flush();
    expect(snapshot.phase).toBe('updated-unverified');
    expect(snapshot.reason).toBe('api-unavailable');
    expect(snapshot.canRecheck).toBe(true);
    expect(harness.updater.getSnapshot().cleanup).toBe('cleaned');
    expect(replies).toHaveLength(1);
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '2.0.0' });
  });

  test('cleanup refusal or timeout is deferred and does not fail update', async () => {
    const container = new FakeContainer();
    autoCleanup(container, { ok: false, reason: 'clients-open' });
    const storage = markerStorage('2.0.0').storage;
    const harness = createHarness({
      currentVersion: '2.0.0',
      storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => ({ fresh: true, serverVersion: '2.0.0' }),
    });
    const snapshot = await harness.updater.reconcileAfterReload();
    await flush();
    expect(snapshot.phase).toBe('updated');
    expect(harness.updater.getSnapshot().cleanup).toBe('deferred');
    expect(readAttemptMarker(harness.storage)).toBeNull();

    const silentContainer = new FakeContainer();
    const silentWorker = new FakeWorker('activated');
    silentContainer.controller = silentWorker;
    const silentHarness = createHarness({
      currentVersion: '2.0.0',
      storage: markerStorage('2.0.0').storage,
      serviceWorker: silentContainer,
      registration: null,
      timers: new ManualTimers(),
      checkVersion: () => ({ fresh: false }),
    });
    const silentPending = silentHarness.updater.reconcileAfterReload();
    await flush();
    expect(silentHarness.updater.getSnapshot().phase).toBe('updated-unverified');
    expect(silentHarness.updater.getSnapshot().cleanup).toBe('pending');
    await silentHarness.timers.advance(CLEANUP_REPLY_TIMEOUT_MS);
    expect((await silentPending).phase).toBe('updated-unverified');
    expect(silentHarness.updater.getSnapshot().cleanup).toBe('deferred');
    expect(silentHarness.timers.pending).toBe(0);
    expect(readAttemptMarker(silentHarness.storage)).toEqual({ targetVersion: '2.0.0' });
  });

  test('server rollback or change removes marker and reports mismatch without reload', async () => {
    const container = new FakeContainer();
    autoCleanup(container);
    const harness = createHarness({
      currentVersion: '2.0.0',
      storage: markerStorage('2.0.0').storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => ({ fresh: true, serverVersion: '1.9.0' }),
    });
    const snapshot = await harness.updater.reconcileAfterReload();
    await flush();
    expect(snapshot.phase).toBe('server-changed');
    expect(snapshot.serverVersion).toBe('1.9.0');
    expect(snapshot.reason).toBeNull();
    expect(readAttemptMarker(harness.storage)).toBeNull();
    expect(harness.reloadCalls).toHaveLength(0);
  });

  test('client version mismatch after reload keeps marker, skips cleanup and allows retry', async () => {
    const container = new FakeContainer();
    const { worker, replies } = autoCleanup(container);
    const storage = markerStorage('2.0.0').storage;
    const harness = createHarness({
      currentVersion: '1.0.0',
      storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => ({ fresh: true, serverVersion: '2.0.0' }),
    });
    const snapshot = await harness.updater.reconcileAfterReload();
    await flush();
    expect(snapshot.phase).toBe('not-updated');
    expect(snapshot.reason).toBe('client-mismatch');
    expect(snapshot.canRetry).toBe(true);
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '2.0.0' });
    expect(replies).toHaveLength(0);
    expect(worker.messages).toHaveLength(0);
    expect(harness.checkCalls).toBe(0);
    expect(harness.reloadCalls).toHaveLength(0);

    let allowGuard = false;
    const retryHarness = createHarness({
      currentVersion: '1.0.0',
      storage,
      serviceWorker: container,
      registration: null,
      confirmDirty: () => allowGuard,
    });
    const blocked = await retryHarness.updater.retry();
    expect(blocked.phase).toBe('idle');
    expect(readAttemptMarker(storage)).toEqual({ targetVersion: '2.0.0' });
    allowGuard = true;
    const retried = await retryHarness.updater.retry('2.1.0');
    expect(retried.phase).toBe('reloading');
    expect(readAttemptMarker(storage)).toEqual({ targetVersion: '2.1.0' });
  });

  test('recheckVersion keeps marker when API is still unavailable and clears it after recovery', async () => {
    const container = new FakeContainer();
    autoCleanup(container);
    const storage = markerStorage('2.0.0').storage;
    let apiAvailable = false;
    const harness = createHarness({
      currentVersion: '2.0.0',
      storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => (apiAvailable ? { fresh: true, serverVersion: '2.0.0' } : { fresh: false }),
    });
    await harness.updater.reconcileAfterReload();
    await flush();
    expect(harness.updater.getSnapshot().phase).toBe('updated-unverified');
    const failedRecheck = await harness.updater.recheckVersion();
    await flush();
    expect(failedRecheck.phase).toBe('updated-unverified');
    expect(readAttemptMarker(harness.storage)).toEqual({ targetVersion: '2.0.0' });

    apiAvailable = true;
    const recovered = await harness.updater.recheckVersion();
    await flush();
    expect(recovered.phase).toBe('updated');
    expect(recovered.serverVersion).toBe('2.0.0');
    expect(readAttemptMarker(harness.storage)).toBeNull();
    expect(harness.checkCalls).toBe(3);
  });

  test('unavailable sessionStorage does not block reload and fallback cleanup confirms build via worker', async () => {
    const container = new FakeContainer();
    const { worker, replies } = autoCleanup(container);
    const storage = throwingStorage();
    const reloadHarness = createHarness({ serviceWorker: null, storage });
    const reloaded = await reloadHarness.updater.startUpdate('2.0.0');
    expect(reloaded.phase).toBe('reloading');
    expect(reloadHarness.reloadCalls).toHaveLength(1);
    expect(clearAttemptMarker(storage)).toBeUndefined();
    expect(readAttemptMarker(storage)).toBeNull();

    const harness = createHarness({
      currentVersion: '2.0.0',
      currentBuild: 'build-new',
      storage,
      serviceWorker: container,
      registration: null,
      checkVersion: () => {
        throw new Error('must not be called without marker');
      },
    });
    const snapshot = await harness.updater.reconcileAfterReload();
    expect(snapshot.phase).toBe('idle');
    await flush();
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ type: PWA_CLEANUP_MESSAGE, buildId: 'build-new' });
    expect(worker.messages).toHaveLength(1);
    expect(harness.updater.getSnapshot().cleanup).toBe('cleaned');
    expect(harness.checkCalls).toBe(0);
  });

  test('fallback cleanup is deferred when no active worker can confirm build', async () => {
    const harness = createHarness({
      currentVersion: '2.0.0',
      storage: throwingStorage(),
      serviceWorker: null,
      registration: null,
      checkVersion: () => ({ fresh: false }),
    });
    const snapshot = await harness.updater.reconcileAfterReload();
    await flush();
    expect(snapshot.phase).toBe('idle');
    expect(harness.updater.getSnapshot().cleanup).toBe('deferred');
    expect(harness.checkCalls).toBe(0);
  });

  test('marker helpers tolerate malformed JSON and throwing storage', () => {
    const malformed = memoryStorage({ [PWA_UPDATE_MARKER_KEY]: '{bad' }).storage;
    expect(readAttemptMarker(malformed)).toBeNull();
    writeAttemptMarker(malformed, { targetVersion: '3.0.0' });
    expect(readAttemptMarker(malformed)).toEqual({ targetVersion: '3.0.0' });
    clearAttemptMarker(malformed);
    expect(readAttemptMarker(malformed)).toBeNull();
    expect(readAttemptMarker(throwingStorage())).toBeNull();
    expect(writeAttemptMarker(throwingStorage(), { targetVersion: '3.0.0' })).toBe(false);
    expect(() => clearAttemptMarker(throwingStorage())).not.toThrow();
  });
});

// --- Протокол sw.js: запускаем исходник как классический worker в изоляции. ---

interface FakeSwRequest {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
  readonly headers?: { get(name: string): string | null };
}

interface FakeSwResponse {
  readonly status?: number;
  readonly ok?: boolean;
  readonly body?: string;
  readonly headers?: { get(name: string): string | null };
  clone?(): FakeSwResponse;
}

interface FakeRequestInput {
  readonly url: string;
}

function createSwHarness(
  options: {
    shellVersion?: string;
    assets?: string[];
    cacheNames?: string[];
    clients?: () => Promise<{ id: string }[]>;
    fetchImpl?: (request: unknown, init?: unknown) => Promise<unknown>;
  } = {},
) {
  const shellVersion = options.shellVersion ?? 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
  const shellAssets = options.assets ?? ['/assets/app-1.js', '/assets/lucide-library-1.js'];
  const cacheContents = new Map<string, Map<string, FakeSwResponse>>();
  for (const name of options.cacheNames ?? ['mintyflow-shell-' + shellVersion]) {
    cacheContents.set(name, new Map());
  }
  const events: string[] = [];
  const listeners = new Map<string, Set<(event: Record<string, unknown>) => void>>();
  const storage = {
    keysError: false,
    deleteError: false,
  };
  const caches = {
    keys: () => {
      if (storage.keysError) return Promise.reject(new Error('caches.keys failed'));
      return Promise.resolve([...cacheContents.keys()]);
    },
    open: (name: string) => {
      let content = cacheContents.get(name);
      if (!content) {
        content = new Map();
        cacheContents.set(name, content);
      }
      const map = content;
      return Promise.resolve({
        addAll: (requests: FakeSwRequest[]) => {
          for (const request of requests) {
            map.set(new URL(request.url, 'https://app.test').pathname, { status: 200, ok: true });
          }
          return Promise.resolve();
        },
        put: (request: FakeSwRequest, response: FakeSwResponse) => {
          map.set(new URL(request.url, 'https://app.test').pathname, response);
          return Promise.resolve();
        },
        keys: () => Promise.resolve([...map.keys()]),
      });
    },
    delete: (name: string) => {
      if (storage.deleteError) return Promise.reject(new Error('caches.delete failed'));
      return Promise.resolve(cacheContents.delete(name));
    },
    match: (request: unknown, opts?: { cacheName?: string }) => {
      const raw = typeof request === 'string' ? request : (request as { url: string }).url;
      const path = new URL(raw, 'https://app.test').pathname;
      const names = opts?.cacheName ? [opts.cacheName] : [...cacheContents.keys()];
      for (const name of names) {
        const hit = cacheContents.get(name)?.get(path);
        if (hit) return Promise.resolve(hit);
      }
      return Promise.resolve(undefined);
    },
  };
  let skipWaitingCalls = 0;
  let claimCalls = 0;
  const clients: { id: string }[] = [];
  const self = {
    location: { origin: 'https://app.test' },
    clients: {
      matchAll: options.clients ?? (() => Promise.resolve(clients)),
      claim: () => {
        claimCalls += 1;
        return Promise.resolve();
      },
    },
    skipWaiting: (): Promise<void> => {
      skipWaitingCalls += 1;
      events.push('skipWaiting');
      return Promise.resolve();
    },
    addEventListener: (type: string, listener: (event: Record<string, unknown>) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
  };
  const fetchImpl =
    options.fetchImpl ??
    (() => {
      const response: FakeSwResponse = {
        status: 200,
        ok: true,
        headers: { get: () => 'application/javascript' },
      };
      return Promise.resolve({ ...response, clone: () => response });
    });
  class FakeRequest {
    readonly url: string;
    readonly method: string;
    readonly mode: string;
    constructor(input: string | FakeRequestInput) {
      this.url = typeof input === 'string' ? input : input.url;
      this.method = 'GET';
      this.mode = 'cors';
    }
  }
  const source = `const shell = ${JSON.stringify({ version: shellVersion, assets: shellAssets })};\n${swSource}`;
  // Исходник worker исполняется в изолированном контексте теста.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const factory = new Function('self', 'caches', 'fetch', 'Request', 'Response', 'AbortSignal', source) as (
    ...args: unknown[]
  ) => void;
  factory(
    self,
    caches,
    fetchImpl,
    FakeRequest,
    { error: () => ({ status: 0, ok: false }) },
    { timeout: () => undefined },
  );

  async function dispatch(type: string, event: Record<string, unknown>): Promise<void> {
    const pending: Promise<unknown>[] = [];
    const withWait = {
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(Promise.resolve(promise));
      },
    };
    for (const listener of [...(listeners.get(type) ?? [])]) listener(withWait);
    await Promise.all(pending);
    await flush(10);
  }

  function fetchEvent(path: string, mode = 'cors') {
    let response: Promise<unknown> | null = null;
    const event = {
      request: {
        url: 'https://app.test' + path,
        method: 'GET',
        mode,
      } satisfies FakeSwRequest,
      respondWith: (promise: Promise<unknown>) => {
        response = Promise.resolve(promise);
      },
    };
    for (const listener of [...(listeners.get('fetch') ?? [])]) listener(event);
    return response;
  }

  return {
    self,
    caches,
    cacheContents,
    events,
    storage,
    clients,
    dispatch,
    source,
    get skipWaitingCalls() {
      return skipWaitingCalls;
    },
    get claimCalls() {
      return claimCalls;
    },
    fetchEvent(path: string, mode = 'cors'): Promise<FakeSwResponse> {
      const response = fetchEvent(path, mode);
      if (response === null) throw new Error('fetch event was not intercepted');
      return response as Promise<FakeSwResponse>;
    },
    fetchEventIntercepted(path: string, mode = 'cors'): boolean {
      return fetchEvent(path, mode) !== null;
    },
    async message(
      data: Record<string, unknown>,
      source: { id?: string; postMessage: (payload: Record<string, unknown>) => void } | null,
    ): Promise<void> {
      await dispatch('message', { data, source });
    },
  };
}

describe('sw.js protocol and caching', () => {
  test('install caches current shell without lucide library', async () => {
    const sw = createSwHarness();
    await sw.dispatch('install', {});
    const current = sw.cacheContents.get(
      'mintyflow-shell-' + 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    );
    expect([...(current?.keys() ?? [])]).toEqual(['/', '/assets/app-1.js']);
  });

  test('activate keeps old shell caches while clients are open and does not claim', async () => {
    const oldVersion = 'oldversion00000000000000000000000000000000000000000000000000000000';
    const sw = createSwHarness({ cacheNames: ['mintyflow-shell-' + oldVersion] });
    sw.clients.push({ id: 'old-tab' });
    // Текущий кэш добавляется при установке; имитируем его наличие.
    sw.cacheContents.set(
      'mintyflow-shell-' + 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      new Map(),
    );
    await sw.dispatch('activate', {});
    expect(sw.cacheContents.has('mintyflow-shell-' + oldVersion)).toBe(true);
    expect(sw.claimCalls).toBe(0);
  });

  test('activate deletes old caches only when there are no window clients', async () => {
    const oldVersion = 'oldversion00000000000000000000000000000000000000000000000000000000';
    const sw = createSwHarness({ cacheNames: ['mintyflow-shell-' + oldVersion] });
    sw.cacheContents.set(
      'mintyflow-shell-' + 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
      new Map(),
    );
    await sw.dispatch('activate', {});
    expect(sw.cacheContents.has('mintyflow-shell-' + oldVersion)).toBe(false);
    expect(sw.claimCalls).toBe(1);
  });

  test('activate claims first install with no old caches', async () => {
    const sw = createSwHarness();
    sw.clients.push({ id: 'new-tab' });
    await sw.dispatch('activate', {});
    expect(sw.claimCalls).toBe(1);
  });

  test('activate preserves old caches when checking clients fails', async () => {
    const oldVersion = 'oldversion00000000000000000000000000000000000000000000000000000000';
    const sw = createSwHarness({
      cacheNames: ['mintyflow-shell-' + oldVersion],
      clients: () => Promise.reject(new Error('clients unavailable')),
    });
    await sw.dispatch('activate', {});
    expect(sw.cacheContents.has('mintyflow-shell-' + oldVersion)).toBe(true);
    expect(sw.claimCalls).toBe(0);
  });

  test('activate answers ok before skipWaiting and does not delete caches', async () => {
    const oldVersion = 'oldversion00000000000000000000000000000000000000000000000000000000';
    const sw = createSwHarness({
      cacheNames: ['mintyflow-shell-' + oldVersion],
      clients: () => Promise.resolve([{ id: 'tab-1' }]),
    });
    const replies: Record<string, unknown>[] = [];
    await sw.message(
      { type: PWA_ACTIVATE_MESSAGE, protocol: 1, requestId: 'r-1', buildId: 'build-1' },
      {
        id: 'tab-1',
        postMessage: (payload) => {
          replies.push(payload);
          sw.events.push('activate-result');
        },
      },
    );
    expect(replies).toEqual([
      {
        type: PWA_ACTIVATE_RESULT_MESSAGE,
        protocol: 1,
        requestId: 'r-1',
        ok: true,
      },
    ]);
    expect(sw.events).toEqual(['activate-result', 'skipWaiting']);
    expect(sw.skipWaitingCalls).toBe(1);
    expect(sw.cacheContents.has('mintyflow-shell-' + oldVersion)).toBe(true);
  });

  test('activate refuses with clients-open when another window exists and does not skipWaiting', async () => {
    const sw = createSwHarness({
      clients: () => Promise.resolve([{ id: 'tab-1' }, { id: 'tab-2' }]),
    });
    const replies: Record<string, unknown>[] = [];
    await sw.message(
      { type: PWA_ACTIVATE_MESSAGE, protocol: 1, requestId: 'r-1', buildId: 'build-1' },
      { id: 'tab-1', postMessage: (payload) => replies.push(payload) },
    );
    expect(replies[0]).toMatchObject({ ok: false, reason: 'clients-open' });
    expect(sw.skipWaitingCalls).toBe(0);
  });

  test('activate refuses with check-failed on clients error, missing source id or source', async () => {
    const failing = createSwHarness({ clients: () => Promise.reject(new Error('clients failed')) });
    const replies: Record<string, unknown>[] = [];
    await failing.message(
      { type: PWA_ACTIVATE_MESSAGE, protocol: 1, requestId: 'r-1', buildId: 'build-1' },
      { id: 'tab-1', postMessage: (payload) => replies.push(payload) },
    );
    expect(replies[0]).toMatchObject({ ok: false, reason: 'check-failed' });
    expect(failing.skipWaitingCalls).toBe(0);

    const noId = createSwHarness();
    const noIdReplies: Record<string, unknown>[] = [];
    await noId.message(
      { type: PWA_ACTIVATE_MESSAGE, protocol: 1, requestId: 'r-2', buildId: 'build-1' },
      { postMessage: (payload) => noIdReplies.push(payload) },
    );
    expect(noIdReplies[0]).toMatchObject({ ok: false, reason: 'check-failed' });
    expect(noId.skipWaitingCalls).toBe(0);

    const noSource = createSwHarness();
    await noSource.message({ type: PWA_ACTIVATE_MESSAGE, protocol: 1, requestId: 'r-3', buildId: 'build-1' }, null);
    expect(noSource.skipWaitingCalls).toBe(0);
  });

  test('activate answers unsupported for another protocol version', async () => {
    const sw = createSwHarness({ clients: () => Promise.resolve([]) });
    const replies: Record<string, unknown>[] = [];
    await sw.message(
      { type: PWA_ACTIVATE_MESSAGE, protocol: 2, requestId: 'r-1', buildId: 'build-1' },
      { id: 'tab-1', postMessage: (payload) => replies.push(payload) },
    );
    expect(replies[0]).toMatchObject({ protocol: 1, ok: false, reason: 'unsupported' });
    expect(sw.skipWaitingCalls).toBe(0);
  });

  test('cleanup deletes only old shell caches when buildId matches and sender is alone', async () => {
    const currentVersion = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    const sw = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: [
        'mintyflow-shell-' + currentVersion,
        'mintyflow-shell-old-1',
        'mintyflow-shell-old-2',
        'unrelated-cache',
      ],
      clients: () => Promise.resolve([{ id: 'tab-1' }]),
    });
    const replies: Record<string, unknown>[] = [];
    await sw.message(
      { type: PWA_CLEANUP_MESSAGE, protocol: 1, requestId: 'c-1', buildId: currentVersion.slice(0, 8) },
      { id: 'tab-1', postMessage: (payload) => replies.push(payload) },
    );
    expect(replies[0]).toMatchObject({ type: PWA_CLEANUP_RESULT_MESSAGE, protocol: 1, ok: true });
    expect(sw.cacheContents.has('mintyflow-shell-' + currentVersion)).toBe(true);
    expect(sw.cacheContents.has('mintyflow-shell-old-1')).toBe(false);
    expect(sw.cacheContents.has('mintyflow-shell-old-2')).toBe(false);
    expect(sw.cacheContents.has('unrelated-cache')).toBe(true);
  });

  test('cleanup refuses mismatched buildId, other clients and check errors without deleting caches', async () => {
    const currentVersion = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    const mismatch = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: ['mintyflow-shell-' + currentVersion, 'mintyflow-shell-old'],
      clients: () => Promise.resolve([{ id: 'tab-1' }]),
    });
    const mismatchReplies: Record<string, unknown>[] = [];
    await mismatch.message(
      { type: PWA_CLEANUP_MESSAGE, protocol: 1, requestId: 'c-1', buildId: 'wrong' },
      { id: 'tab-1', postMessage: (payload) => mismatchReplies.push(payload) },
    );
    expect(mismatchReplies[0]).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(mismatch.cacheContents.has('mintyflow-shell-old')).toBe(true);

    const otherClients = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: ['mintyflow-shell-' + currentVersion, 'mintyflow-shell-old'],
      clients: () => Promise.resolve([{ id: 'tab-1' }, { id: 'tab-2' }]),
    });
    const otherReplies: Record<string, unknown>[] = [];
    await otherClients.message(
      {
        type: PWA_CLEANUP_MESSAGE,
        protocol: 1,
        requestId: 'c-2',
        buildId: currentVersion.slice(0, 8),
      },
      { id: 'tab-1', postMessage: (payload) => otherReplies.push(payload) },
    );
    expect(otherReplies[0]).toMatchObject({ ok: false, reason: 'clients-open' });
    expect(otherClients.cacheContents.has('mintyflow-shell-old')).toBe(true);

    const failing = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: ['mintyflow-shell-' + currentVersion, 'mintyflow-shell-old'],
      clients: () => Promise.reject(new Error('clients failed')),
    });
    const failingReplies: Record<string, unknown>[] = [];
    await failing.message(
      {
        type: PWA_CLEANUP_MESSAGE,
        protocol: 1,
        requestId: 'c-3',
        buildId: currentVersion.slice(0, 8),
      },
      { id: 'tab-1', postMessage: (payload) => failingReplies.push(payload) },
    );
    expect(failingReplies[0]).toMatchObject({ ok: false, reason: 'check-failed' });
    expect(failing.cacheContents.has('mintyflow-shell-old')).toBe(true);

    const badProtocol = createSwHarness({ shellVersion: currentVersion });
    const protocolReplies: Record<string, unknown>[] = [];
    await badProtocol.message(
      { type: PWA_CLEANUP_MESSAGE, protocol: 2, requestId: 'c-4', buildId: currentVersion.slice(0, 8) },
      { id: 'tab-1', postMessage: (payload) => protocolReplies.push(payload) },
    );
    expect(protocolReplies[0]).toMatchObject({ ok: false, reason: 'unsupported' });
  });

  test('fetch serves old-build assets from any preserved shell cache before network', async () => {
    const currentVersion = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    let networkCalls = 0;
    const sw = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: ['mintyflow-shell-' + currentVersion, 'mintyflow-shell-old-1', 'mintyflow-shell-old-2'],
      fetchImpl: () => {
        networkCalls += 1;
        return Promise.resolve({ status: 200, ok: true, body: 'network' });
      },
    });
    sw.cacheContents.get('mintyflow-shell-old-2')?.set('/assets/old-chunk.js', { body: 'old-chunk' });
    const response = await sw.fetchEvent('/assets/old-chunk.js');
    expect(response).toEqual({ body: 'old-chunk' });
    expect(networkCalls).toBe(0);
  });

  test('fetch keeps network fallback for unknown assets, api exclusion and navigation fallback', async () => {
    const currentVersion = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    let networkCalls = 0;
    const sw = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: ['mintyflow-shell-' + currentVersion],
      fetchImpl: (request) => {
        networkCalls += 1;
        const url = (request as { url: string }).url;
        if (new URL(url).pathname === '/') return Promise.reject(new Error('offline'));
        return Promise.resolve({ status: 200, ok: true, body: 'network:' + url });
      },
    });
    expect(sw.fetchEventIntercepted('/api/health')).toBe(false);
    expect(await sw.fetchEvent('/assets/unknown.js')).toEqual({
      status: 200,
      ok: true,
      body: 'network:https://app.test/assets/unknown.js',
    });
    expect(networkCalls).toBe(1);
    sw.cacheContents.get('mintyflow-shell-' + currentVersion)?.set('/', { body: 'shell' });
    expect(await sw.fetchEvent('/', 'navigate')).toEqual({ body: 'shell' });
  });

  test('fetch caches lucide library responses online and serves current shell assets from current cache', async () => {
    const currentVersion = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    let networkCalls = 0;
    const sw = createSwHarness({
      shellVersion: currentVersion,
      cacheNames: ['mintyflow-shell-' + currentVersion],
      fetchImpl: () => {
        networkCalls += 1;
        const response: FakeSwResponse = {
          status: 200,
          ok: true,
          headers: { get: (name: string) => (name === 'content-type' ? 'application/javascript' : null) },
          body: 'lucide-network',
        };
        return Promise.resolve({ ...response, clone: () => response });
      },
    });
    sw.cacheContents.get('mintyflow-shell-' + currentVersion)?.set('/assets/app-1.js', { body: 'current' });
    expect(await sw.fetchEvent('/assets/app-1.js')).toEqual({ body: 'current' });
    expect(networkCalls).toBe(0);
    const fresh = await sw.fetchEvent('/assets/lucide-library-1.js');
    expect(fresh.body).toBe('lucide-network');
    expect(networkCalls).toBe(1);
    expect(sw.cacheContents.get('mintyflow-shell-' + currentVersion)?.has('/assets/lucide-library-1.js')).toBe(
      true,
    );
    expect(await sw.fetchEvent('/assets/lucide-library-1.js')).toMatchObject({ body: 'lucide-network' });
    expect(networkCalls).toBe(1);
  });
});
