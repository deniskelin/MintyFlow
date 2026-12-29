/**
 * Клиентский контроллер обновления PWA и версионированный протокол с service worker.
 *
 * Публичный API:
 * - `createPwaUpdater(deps)` / `new PwaUpdaterController(deps)` — создаёт контроллер.
 *   Зависимости инжектируемы: `serviceWorker`, `registration` или `getRegistration`,
 *   `sessionStorage`, `confirmDirty`, `checkVersion`, `reload`, `isOnline`,
 *   `beforeUnloadTarget`, `timers`, `createRequestId`, а также `currentVersion` и
 *   `currentBuild` (строка или getter). По умолчанию используются браузерные API и
 *   `checkHealth` из `system-info`.
 * - `updater.getSnapshot()` — текущее неизменяемое состояние для UI.
 * - `updater.subscribe(listener)` — подписка на изменения снимка; возвращает отписку.
 * - `updater.startUpdate(targetVersion)` — явный запуск попытки обновления. Возвращает
 *   Promise, который разрешается в состоянии покоя: терминальные `failed`, `refused`,
 *   `needs-close`, либо `reloading` (после чего страницу перезагрузит `controllerchange`
 *   или обычная перезагрузка). Promise не отклоняется.
 * - `updater.retry(targetVersion?)` — явный повтор с новым или прежним целевым версиона.
 * - `updater.reconcileAfterReload()` (алиас `resumeAfterReload()`) — вызывается после
 *   загрузки страницы: локально подтверждает целевую сборку по отметке в `sessionStorage`,
 *   отправляет cleanup независимо от API и отдельно проверяет версию сервера. Может
 *   очистить/сохранить/удалить отметку по правилам раздела 4.5. При недоступном
 *   `sessionStorage` пытается подтвердить совпадение сборки через cleanup-сообщение.
 * - `updater.recheckVersion()` — повторная API-проверка после `updated-unverified`.
 * - `updater.dispose()` — снимает слушатели и таймеры (например, при выгрузке вкладки).
 *
 * `confirmDirty` возвращает `true`, чтобы продолжить (форма чиста или пользователь выбрал
 * «Уйти»), и `false` при «Остаться». Он вызывается перед началом попытки, перед отправкой
 * активации и перед обычной перезагрузкой.
 */
import { APP_BUILD, APP_VERSION } from './build-info';
import { checkHealth } from './system-info';

export const PWA_UPDATE_PROTOCOL = 1 as const;
export const PWA_ACTIVATE_MESSAGE = 'mintyflow.activate' as const;
export const PWA_ACTIVATE_RESULT_MESSAGE = 'mintyflow.activate-result' as const;
export const PWA_CLEANUP_MESSAGE = 'mintyflow.cleanup' as const;
export const PWA_CLEANUP_RESULT_MESSAGE = 'mintyflow.cleanup-result' as const;
export const PWA_UPDATE_MARKER_KEY = 'mintyflow.pwa-update-attempt';
export const ACTIVATION_REPLY_TIMEOUT_MS = 5000;
export const ACTIVE_WAIT_TIMEOUT_MS = 30000;
export const CLEANUP_REPLY_TIMEOUT_MS = 5000;

export type PwaWorkerRefusalReason = 'clients-open' | 'check-failed' | 'unsupported';

export type PwaUpdateReason =
  | PwaWorkerRefusalReason
  | 'activation-timeout'
  | 'install-failed'
  | 'network'
  | 'offline'
  | 'active-timeout'
  | 'unload-cancelled'
  | 'reload-failed'
  | 'client-mismatch'
  | 'api-unavailable';

export type PwaUpdatePhase =
  | 'idle'
  | 'preparing'
  | 'installing'
  | 'waiting'
  | 'requesting-activation'
  | 'reloading'
  | 'failed'
  | 'refused'
  | 'needs-close'
  | 'verifying'
  | 'updated'
  | 'updated-unverified'
  | 'server-changed'
  | 'not-updated';

export type PwaCleanupStatus = 'idle' | 'pending' | 'cleaned' | 'deferred';

export interface PwaUpdateSnapshot {
  readonly phase: PwaUpdatePhase;
  readonly targetVersion: string | null;
  readonly currentVersion: string;
  readonly currentBuild: string;
  readonly reason: PwaUpdateReason | null;
  readonly canRetry: boolean;
  readonly canRecheck: boolean;
  readonly serverVersion: string | null;
  readonly cleanup: PwaCleanupStatus;
}

export interface PwaAttemptMarker {
  readonly targetVersion: string;
}

export interface PwaSessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type PwaTimerHandle = number | object;

// Таймеры намеренно абстрагированы, чтобы тесты не зависели от глобальных часов.
export interface PwaTimerApi {
  setTimeout: (callback: () => void, delayMs: number) => PwaTimerHandle;
  clearTimeout: (handle: PwaTimerHandle) => void;
  now: () => number;
}

export interface PwaEventTargetLike {
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface PwaWorkerLike {
  readonly state?: string;
  postMessage(message: unknown): void;
  addEventListener?(type: string, listener: (event: unknown) => void): void;
  removeEventListener?(type: string, listener: (event: unknown) => void): void;
}

export interface PwaRegistrationLike {
  readonly installing?: PwaWorkerLike | null;
  readonly waiting?: PwaWorkerLike | null;
  readonly active?: PwaWorkerLike | null;
  update?(): Promise<void>;
}

export interface PwaServiceWorkerLike extends PwaEventTargetLike {
  readonly controller?: PwaWorkerLike | null;
  getRegistration?(scope?: string): Promise<PwaRegistrationLike | undefined>;
}

export interface PwaVersionCheckResult {
  readonly fresh: boolean;
  readonly serverVersion?: string;
}

export type PwaVersionCheck = () =>
  PwaVersionCheckResult | null | undefined | Promise<PwaVersionCheckResult | null | undefined>;

export interface PwaUpdaterDependencies {
  readonly currentVersion?: string | (() => string);
  readonly currentBuild?: string | (() => string);
  readonly serviceWorker?: PwaServiceWorkerLike | null;
  readonly registration?: PwaRegistrationLike | null;
  readonly getRegistration?: () => Promise<PwaRegistrationLike | null | undefined>;
  readonly sessionStorage?: PwaSessionStorage | null;
  readonly checkVersion?: PwaVersionCheck;
  readonly confirmDirty?: () => boolean | Promise<boolean>;
  readonly reload?: () => void;
  readonly isOnline?: () => boolean;
  readonly beforeUnloadTarget?: PwaEventTargetLike | null;
  readonly timers?: Partial<PwaTimerApi>;
  readonly createRequestId?: () => string;
}

export interface PwaUpdater {
  getSnapshot(): PwaUpdateSnapshot;
  subscribe(listener: (snapshot: PwaUpdateSnapshot) => void): () => void;
  startUpdate(targetVersion: string): Promise<PwaUpdateSnapshot>;
  retry(targetVersion?: string): Promise<PwaUpdateSnapshot>;
  reconcileAfterReload(): Promise<PwaUpdateSnapshot>;
  resumeAfterReload(): Promise<PwaUpdateSnapshot>;
  recheckVersion(): Promise<PwaUpdateSnapshot>;
  dispose(): void;
}

interface DeadlineState {
  remainingMs: number;
  handle: PwaTimerHandle | null;
  startedAt: number | null;
}

interface ActiveAttempt {
  readonly id: number;
  readonly targetVersion: string;
  readonly requestId: string;
  active: boolean;
  settled: boolean;
  readonly deadline: DeadlineState;
  replyHandle: PwaTimerHandle | null;
  awaitingReply: boolean;
  messageCleanup: (() => void) | null;
  controllerCleanup: (() => void) | null;
  stateCleanup: (() => void) | null;
  statePollHandle: PwaTimerHandle | null;
  readonly resolve: (snapshot: PwaUpdateSnapshot) => void;
  readonly done: Promise<PwaUpdateSnapshot>;
}

interface ReloadWatch {
  readonly attemptId: number;
  readonly targetVersion: string;
  readonly target: PwaEventTargetLike | null;
  listener: ((event: unknown) => void) | null;
  cancelHandle: PwaTimerHandle | null;
  controllerCleanup: (() => void) | null;
  reloaded: boolean;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function nonEmptyString(value: string | undefined): string | null {
  return isNonEmptyString(value) ? value : null;
}

function eventData(event: unknown): Record<string, unknown> | null {
  if (!event || typeof event !== 'object') return null;
  const data = (event as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  return data as Record<string, unknown>;
}

function isBeforeUnloadPrevented(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false;
  const value = event as { defaultPrevented?: unknown; returnValue?: unknown };
  if (value.defaultPrevented === true) return true;
  return typeof value.returnValue === 'string' && value.returnValue.length > 0;
}

let requestSequence = 0;

function defaultRequestId(): string {
  requestSequence += 1;
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Используем резервный идентификатор без криптографического API.
  }
  return `mintyflow-${Date.now()}-${requestSequence}`;
}

function resolveStringSource(source: string | (() => string) | undefined, fallback: string): string {
  if (typeof source === 'string' && source.length > 0) return source;
  if (typeof source === 'function') {
    try {
      const value = source();
      if (isNonEmptyString(value)) return value;
    } catch {
      // Некорректный getter не должен ломать контроллер.
    }
  }
  return fallback;
}

function defaultSessionStorage(): PwaSessionStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function defaultServiceWorker(): PwaServiceWorkerLike | null {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    return navigator.serviceWorker as unknown as PwaServiceWorkerLike;
  } catch {
    return null;
  }
}

function defaultBeforeUnloadTarget(): PwaEventTargetLike | null {
  try {
    return typeof window === 'undefined' ? null : window;
  } catch {
    return null;
  }
}

function defaultReload(): void {
  try {
    if (typeof location !== 'undefined' && typeof location.reload === 'function') location.reload();
  } catch {
    // Ошибку перезагрузки обрабатывает контроллер.
  }
}

function defaultIsOnline(): boolean {
  try {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  } catch {
    return true;
  }
}

async function defaultCheckVersion(): Promise<PwaVersionCheckResult> {
  const health = await checkHealth();
  return health.serverVersion ? { fresh: true, serverVersion: health.serverVersion } : { fresh: false };
}

const defaultTimers: PwaTimerApi = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export function readAttemptMarker(storage: PwaSessionStorage | null | undefined): PwaAttemptMarker | null {
  try {
    const raw = storage?.getItem(PWA_UPDATE_MARKER_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const targetVersion = (parsed as { targetVersion?: unknown }).targetVersion;
    return isNonEmptyString(targetVersion) ? { targetVersion } : null;
  } catch {
    return null;
  }
}

export function writeAttemptMarker(
  storage: PwaSessionStorage | null | undefined,
  marker: PwaAttemptMarker,
): boolean {
  try {
    if (!storage || !isNonEmptyString(marker.targetVersion)) return false;
    storage.setItem(PWA_UPDATE_MARKER_KEY, JSON.stringify({ targetVersion: marker.targetVersion }));
    return true;
  } catch {
    return false;
  }
}

export function clearAttemptMarker(storage: PwaSessionStorage | null | undefined): void {
  try {
    storage?.removeItem(PWA_UPDATE_MARKER_KEY);
  } catch {
    // Недоступное хранилище не мешает обновлению.
  }
}

export class PwaUpdaterController implements PwaUpdater {
  private readonly serviceWorker: PwaServiceWorkerLike | null;
  private readonly registrationProvided: boolean;
  private readonly fixedRegistration: PwaRegistrationLike | null;
  private readonly getRegistrationDependency: (() => Promise<PwaRegistrationLike | null | undefined>) | null;
  private readonly storage: PwaSessionStorage | null;
  private readonly versionCheck: PwaVersionCheck;
  private readonly guard: (() => boolean | Promise<boolean>) | null;
  private readonly reloadImpl: () => void;
  private readonly onlineCheck: () => boolean;
  private readonly beforeUnloadTarget: PwaEventTargetLike | null;
  private readonly timers: PwaTimerApi;
  private readonly requestIdFactory: (() => string) | null;
  private readonly currentVersion: string;
  private readonly currentBuild: string;
  private readonly listeners = new Set<(snapshot: PwaUpdateSnapshot) => void>();

  private snapshot: PwaUpdateSnapshot;
  private activeAttempt: ActiveAttempt | null = null;
  private reloadWatch: ReloadWatch | null = null;
  private cleanupSequence = 0;
  private cleanupToken = 0;
  private cleanupTimer: PwaTimerHandle | null = null;
  private cleanupListener: (() => void) | null = null;
  private attemptSequence = 0;
  private starting = false;
  private reconciling = false;
  private disposed = false;

  constructor(deps: PwaUpdaterDependencies = {}) {
    this.serviceWorker = deps.serviceWorker === undefined ? defaultServiceWorker() : deps.serviceWorker;
    this.registrationProvided = deps.registration !== undefined;
    this.fixedRegistration = deps.registration ?? null;
    this.getRegistrationDependency = deps.getRegistration ?? null;
    this.storage = deps.sessionStorage === undefined ? defaultSessionStorage() : deps.sessionStorage;
    this.versionCheck = deps.checkVersion ?? defaultCheckVersion;
    this.guard = deps.confirmDirty ?? null;
    this.reloadImpl = deps.reload ?? defaultReload;
    this.onlineCheck = deps.isOnline ?? defaultIsOnline;
    this.beforeUnloadTarget =
      deps.beforeUnloadTarget === undefined ? defaultBeforeUnloadTarget() : deps.beforeUnloadTarget;
    this.requestIdFactory = deps.createRequestId ?? null;
    this.timers = { ...defaultTimers, ...deps.timers };
    this.currentVersion = resolveStringSource(deps.currentVersion, APP_VERSION);
    this.currentBuild = resolveStringSource(deps.currentBuild, APP_BUILD);
    this.snapshot = Object.freeze({
      phase: 'idle',
      targetVersion: null,
      currentVersion: this.currentVersion,
      currentBuild: this.currentBuild,
      reason: null,
      canRetry: false,
      canRecheck: false,
      serverVersion: null,
      cleanup: 'idle',
    });
  }

  public getSnapshot(): PwaUpdateSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: (snapshot: PwaUpdateSnapshot) => void): () => void {
    if (this.disposed) return () => undefined;
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private startBlocked(includeStarting: boolean): boolean {
    return (
      (includeStarting && this.starting) ||
      this.activeAttempt !== null ||
      this.reloadWatch !== null ||
      this.reconciling ||
      this.snapshot.phase === 'verifying'
    );
  }

  public async startUpdate(targetVersion: string): Promise<PwaUpdateSnapshot> {
    let attempt: ActiveAttempt | null = null;
    try {
      if (this.disposed || !isNonEmptyString(targetVersion)) return this.snapshot;
      if (this.startBlocked(true)) return this.snapshot;
      const previousSnapshot = this.snapshot;
      this.updateSnapshot({
        phase: 'preparing',
        targetVersion,
        reason: null,
        canRetry: false,
        canRecheck: false,
        serverVersion: null,
      });
      this.starting = true;
      let allowed = false;
      try {
        allowed = await this.runGuard();
      } finally {
        this.starting = false;
      }
      if (this.disposed) return this.snapshot;
      if (!allowed) {
        this.setSnapshot(previousSnapshot);
        return this.snapshot;
      }
      if (this.startBlocked(false)) {
        this.setSnapshot(previousSnapshot);
        return this.snapshot;
      }
      this.cancelCleanup();
      clearAttemptMarker(this.storage);
      attempt = this.beginAttempt(targetVersion);
      void this.executeAttempt(attempt).catch(() => {
        if (attempt && attempt.active) this.finishAttempt(attempt, 'failed', 'install-failed');
      });
      return await attempt.done;
    } catch {
      if (attempt && attempt.active) this.finishAttempt(attempt, 'failed', 'install-failed');
      return this.snapshot;
    }
  }

  public retry(targetVersion?: string): Promise<PwaUpdateSnapshot> {
    try {
      const marker = readAttemptMarker(this.storage);
      const target = nonEmptyString(targetVersion) ?? this.snapshot.targetVersion ?? marker?.targetVersion ?? null;
      if (!target) return Promise.resolve(this.snapshot);
      return this.startUpdate(target);
    } catch {
      return Promise.resolve(this.snapshot);
    }
  }

  public async reconcileAfterReload(): Promise<PwaUpdateSnapshot> {
    try {
      if (this.disposed || this.starting || this.reconciling || this.activeAttempt || this.reloadWatch) {
        return this.snapshot;
      }
      if (this.snapshot.phase === 'verifying') return this.snapshot;
      this.reconciling = true;
      try {
        const marker = readAttemptMarker(this.storage);
        if (!marker) {
          // Без отметки (в том числе при недоступном sessionStorage) подтверждаем сборку
          // через cleanup-сообщение: воркер сверит buildId отправителя со своей сборкой.
          if (this.snapshot.phase === 'idle') this.startCleanup();
          return this.snapshot;
        }
        const target = marker.targetVersion;
        if (this.currentVersion !== target) {
          this.cancelCleanup();
          this.updateSnapshot({
            phase: 'not-updated',
            targetVersion: target,
            reason: 'client-mismatch',
            canRetry: true,
            canRecheck: false,
            serverVersion: null,
            cleanup: 'idle',
          });
          return this.snapshot;
        }
        this.updateSnapshot({
          phase: 'verifying',
          targetVersion: target,
          reason: null,
          canRetry: false,
          canRecheck: false,
          serverVersion: null,
          cleanup: 'pending',
        });
        this.startCleanup();
        await this.verifyAfterLocalConfirmation(target);
        return this.snapshot;
      } finally {
        this.reconciling = false;
      }
    } catch {
      return this.snapshot;
    }
  }

  public resumeAfterReload(): Promise<PwaUpdateSnapshot> {
    return this.reconcileAfterReload();
  }

  public async recheckVersion(): Promise<PwaUpdateSnapshot> {
    try {
      if (this.disposed || this.starting || this.reconciling || this.activeAttempt || this.reloadWatch) {
        return this.snapshot;
      }
      if (this.snapshot.phase !== 'updated-unverified') return this.snapshot;
      const marker = readAttemptMarker(this.storage);
      if (!marker || marker.targetVersion !== this.currentVersion) return this.snapshot;
      this.reconciling = true;
      try {
        const target = marker.targetVersion;
        this.updateSnapshot({
          phase: 'verifying',
          targetVersion: target,
          reason: null,
          canRetry: false,
          canRecheck: false,
          serverVersion: null,
          cleanup: this.snapshot.cleanup,
        });
        this.startCleanup();
        await this.verifyAfterLocalConfirmation(target);
        return this.snapshot;
      } finally {
        this.reconciling = false;
      }
    } catch {
      return this.snapshot;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const attempt = this.activeAttempt;
    this.activeAttempt = null;
    if (attempt) {
      attempt.active = false;
      this.cleanupAttempt(attempt);
      this.settleAttempt(attempt);
    }
    this.cancelReloadWatch();
    this.cancelCleanup();
    this.listeners.clear();
  }

  private setSnapshot(next: PwaUpdateSnapshot): void {
    const frozen: PwaUpdateSnapshot = Object.freeze({ ...next });
    if (
      frozen.phase === this.snapshot.phase &&
      frozen.targetVersion === this.snapshot.targetVersion &&
      frozen.currentVersion === this.snapshot.currentVersion &&
      frozen.currentBuild === this.snapshot.currentBuild &&
      frozen.reason === this.snapshot.reason &&
      frozen.canRetry === this.snapshot.canRetry &&
      frozen.canRecheck === this.snapshot.canRecheck &&
      frozen.serverVersion === this.snapshot.serverVersion &&
      frozen.cleanup === this.snapshot.cleanup
    ) {
      return;
    }
    this.snapshot = frozen;
    for (const listener of [...this.listeners]) {
      try {
        listener(frozen);
      } catch {
        // Ошибка подписчика не должна ломать обновление.
      }
    }
  }

  private updateSnapshot(patch: Partial<PwaUpdateSnapshot>): void {
    this.setSnapshot({ ...this.snapshot, ...patch });
  }

  private async runGuard(): Promise<boolean> {
    if (!this.guard) return true;
    try {
      return (await this.guard()) === true;
    } catch {
      return false;
    }
  }

  private isOnlineSafe(): boolean {
    try {
      return this.onlineCheck() !== false;
    } catch {
      return false;
    }
  }

  private newRequestId(): string {
    if (this.requestIdFactory) {
      try {
        const value = this.requestIdFactory();
        if (isNonEmptyString(value)) return value;
      } catch {
        // Переходим к резервному идентификатору.
      }
    }
    return defaultRequestId();
  }

  private beginAttempt(targetVersion: string): ActiveAttempt {
    let resolveAttempt: (snapshot: PwaUpdateSnapshot) => void = () => undefined;
    const done = new Promise<PwaUpdateSnapshot>((resolve) => {
      resolveAttempt = resolve;
    });
    const attempt: ActiveAttempt = {
      id: (this.attemptSequence += 1),
      targetVersion,
      requestId: this.newRequestId(),
      active: true,
      settled: false,
      deadline: {
        remainingMs: ACTIVE_WAIT_TIMEOUT_MS,
        handle: null,
        startedAt: null,
      },
      replyHandle: null,
      awaitingReply: false,
      messageCleanup: null,
      controllerCleanup: null,
      stateCleanup: null,
      statePollHandle: null,
      resolve: resolveAttempt,
      done,
    };
    this.activeAttempt = attempt;
    this.updateSnapshot({
      phase: 'preparing',
      targetVersion,
      reason: null,
      canRetry: false,
      canRecheck: false,
      serverVersion: null,
      cleanup: 'idle',
    });
    this.armDeadline(attempt);
    return attempt;
  }

  private armDeadline(attempt: ActiveAttempt): void {
    if (!attempt.active || attempt.deadline.handle !== null) return;
    if (attempt.deadline.remainingMs <= 0) {
      this.finishAttempt(attempt, 'failed', 'active-timeout');
      return;
    }
    attempt.deadline.startedAt = this.timers.now();
    attempt.deadline.handle = this.timers.setTimeout(() => {
      attempt.deadline.handle = null;
      attempt.deadline.startedAt = null;
      attempt.deadline.remainingMs = 0;
      if (attempt.active && this.activeAttempt === attempt) {
        this.finishAttempt(attempt, 'failed', 'active-timeout');
      }
    }, attempt.deadline.remainingMs);
  }

  private pauseDeadline(attempt: ActiveAttempt): void {
    if (attempt.deadline.handle !== null) {
      this.timers.clearTimeout(attempt.deadline.handle);
      attempt.deadline.handle = null;
      if (attempt.deadline.startedAt !== null) {
        const elapsed = Math.max(0, this.timers.now() - attempt.deadline.startedAt);
        attempt.deadline.remainingMs = Math.max(0, attempt.deadline.remainingMs - elapsed);
      }
    }
    attempt.deadline.startedAt = null;
  }

  private resumeDeadline(attempt: ActiveAttempt): void {
    if (!attempt.active) return;
    if (attempt.deadline.handle !== null) return;
    this.armDeadline(attempt);
  }

  private stopDeadline(attempt: ActiveAttempt): void {
    if (attempt.deadline.handle !== null) {
      this.timers.clearTimeout(attempt.deadline.handle);
      attempt.deadline.handle = null;
    }
    attempt.deadline.startedAt = null;
    attempt.deadline.remainingMs = 0;
  }

  private clearReplyTimer(attempt: ActiveAttempt): void {
    if (attempt.replyHandle !== null) {
      this.timers.clearTimeout(attempt.replyHandle);
      attempt.replyHandle = null;
    }
  }

  private removeMessageListener(attempt: ActiveAttempt): void {
    const cleanup = attempt.messageCleanup;
    attempt.messageCleanup = null;
    if (cleanup) {
      try {
        cleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
    }
  }

  private removeControllerListener(attempt: ActiveAttempt): void {
    const cleanup = attempt.controllerCleanup;
    attempt.controllerCleanup = null;
    if (cleanup) {
      try {
        cleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
    }
  }

  private removeStateListener(attempt: ActiveAttempt): void {
    const cleanup = attempt.stateCleanup;
    attempt.stateCleanup = null;
    if (cleanup) {
      try {
        cleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
    }
  }

  private cleanupWaitingInfrastructure(attempt: ActiveAttempt): void {
    this.stopDeadline(attempt);
    this.clearReplyTimer(attempt);
    this.removeMessageListener(attempt);
    this.removeStateListener(attempt);
    attempt.awaitingReply = false;
  }

  private cleanupAttempt(attempt: ActiveAttempt): void {
    this.cleanupWaitingInfrastructure(attempt);
    this.removeControllerListener(attempt);
  }

  private settleAttempt(attempt: ActiveAttempt): void {
    if (attempt.settled) return;
    attempt.settled = true;
    attempt.resolve(this.snapshot);
  }

  private abandonAttempt(attempt: ActiveAttempt): void {
    if (!attempt.active) return;
    attempt.active = false;
    this.cleanupAttempt(attempt);
    if (this.activeAttempt === attempt) this.activeAttempt = null;
    this.settleAttempt(attempt);
  }

  private finishAttempt(
    attempt: ActiveAttempt,
    phase: 'failed' | 'refused' | 'needs-close',
    reason: PwaUpdateReason,
  ): void {
    if (!attempt.active) return;
    attempt.active = false;
    this.cleanupAttempt(attempt);
    if (this.activeAttempt === attempt) this.activeAttempt = null;
    this.updateSnapshot({
      phase,
      targetVersion: attempt.targetVersion,
      reason,
      canRetry: true,
      canRecheck: false,
      serverVersion: null,
    });
    this.settleAttempt(attempt);
  }

  private async executeAttempt(attempt: ActiveAttempt): Promise<void> {
    const sw = this.serviceWorker;
    if (!sw) {
      await this.ordinaryReload(attempt);
      return;
    }
    const registration = await this.resolveRegistration(sw);
    if (!attempt.active) return;
    if (!registration) {
      await this.ordinaryReload(attempt);
      return;
    }
    let waiting = registration.waiting ?? null;
    if (waiting) {
      await this.activateWaiting(attempt, sw, waiting);
      return;
    }
    const installing = registration.installing ?? null;
    if (installing) {
      this.watchInstalling(attempt, sw, registration, installing);
      return;
    }
    if (typeof registration.update === 'function') {
      try {
        await registration.update();
      } catch {
        if (!attempt.active) return;
        this.finishAttempt(attempt, 'failed', this.isOnlineSafe() ? 'network' : 'offline');
        return;
      }
      if (!attempt.active) return;
      waiting = registration.waiting ?? null;
      if (waiting) {
        await this.activateWaiting(attempt, sw, waiting);
        return;
      }
      const nextInstalling = registration.installing ?? null;
      if (nextInstalling) {
        this.watchInstalling(attempt, sw, registration, nextInstalling);
        return;
      }
    }
    await this.ordinaryReload(attempt);
  }

  private async resolveRegistration(sw: PwaServiceWorkerLike): Promise<PwaRegistrationLike | null> {
    if (this.registrationProvided) return this.fixedRegistration;
    try {
      if (this.getRegistrationDependency) {
        return (await this.getRegistrationDependency()) ?? null;
      }
      if (typeof sw.getRegistration === 'function') {
        return (await sw.getRegistration()) ?? null;
      }
    } catch {
      return null;
    }
    return null;
  }

  private watchInstalling(
    attempt: ActiveAttempt,
    sw: PwaServiceWorkerLike,
    registration: PwaRegistrationLike,
    worker: PwaWorkerLike,
  ): void {
    if (!attempt.active) return;
    this.updateSnapshot({ phase: 'installing' });
    let attached = false;
    const onState = () => {
      if (!attempt.active) return;
      const state = worker.state;
      if (state === 'installed') {
        this.removeStateListener(attempt);
        const waiting = registration.waiting ?? worker;
        void this.activateWaiting(attempt, sw, waiting).catch(() => {
          if (attempt.active) this.finishAttempt(attempt, 'failed', 'install-failed');
        });
      } else if (state === 'activated') {
        this.removeStateListener(attempt);
        void this.ordinaryReload(attempt).catch(() => {
          if (attempt.active) this.finishAttempt(attempt, 'failed', 'install-failed');
        });
      } else if (state === 'redundant') {
        this.removeStateListener(attempt);
        this.finishAttempt(attempt, 'failed', 'install-failed');
      }
    };
    const cleanup = () => {
      if (attempt.statePollHandle !== null) {
        this.timers.clearTimeout(attempt.statePollHandle);
        attempt.statePollHandle = null;
      }
      if (attached && typeof worker.removeEventListener === 'function') {
        try {
          worker.removeEventListener('statechange', onState);
        } catch {
          // Слушатель мог быть уже снят.
        }
      }
      attached = false;
    };
    attempt.stateCleanup = cleanup;
    try {
      if (typeof worker.addEventListener === 'function') {
        worker.addEventListener('statechange', onState);
        attached = true;
      }
    } catch {
      attached = false;
    }
    onState();
    if (attempt.active && !attached && attempt.stateCleanup === cleanup) {
      const tick = () => {
        if (!attempt.active || attempt.stateCleanup !== cleanup) return;
        onState();
        if (attempt.active && attempt.stateCleanup === cleanup) {
          attempt.statePollHandle = this.timers.setTimeout(tick, 50);
        }
      };
      tick();
    }
  }

  private async activateWaiting(
    attempt: ActiveAttempt,
    sw: PwaServiceWorkerLike,
    worker: PwaWorkerLike,
  ): Promise<void> {
    if (!attempt.active) return;
    this.updateSnapshot({ phase: 'waiting' });
    this.pauseDeadline(attempt);
    const proceed = await this.runGuard();
    if (!attempt.active) return;
    if (!proceed) {
      this.abandonAttempt(attempt);
      return;
    }
    this.resumeDeadline(attempt);
    if (!attempt.active) return;
    this.requestActivation(attempt, sw, worker);
  }

  private requestActivation(attempt: ActiveAttempt, sw: PwaServiceWorkerLike, worker: PwaWorkerLike): void {
    if (!attempt.active) return;
    this.updateSnapshot({ phase: 'requesting-activation' });
    const requestId = attempt.requestId;
    const message = {
      type: PWA_ACTIVATE_MESSAGE,
      protocol: PWA_UPDATE_PROTOCOL,
      requestId,
      buildId: this.currentBuild,
    };
    const onMessage = (event: unknown) => this.handleActivateResult(attempt, requestId, event);
    const onControllerChange = () => this.handleControllerChange(attempt);
    try {
      sw.addEventListener('message', onMessage);
      attempt.messageCleanup = () => {
        try {
          sw.removeEventListener('message', onMessage);
        } catch {
          // Слушатель мог быть уже снят.
        }
      };
    } catch {
      attempt.messageCleanup = null;
    }
    try {
      sw.addEventListener('controllerchange', onControllerChange);
      attempt.controllerCleanup = () => {
        try {
          sw.removeEventListener('controllerchange', onControllerChange);
        } catch {
          // Слушатель мог быть уже снят.
        }
      };
    } catch {
      attempt.controllerCleanup = null;
    }
    attempt.awaitingReply = true;
    attempt.replyHandle = this.timers.setTimeout(() => {
      attempt.replyHandle = null;
      if (!attempt.active || !attempt.awaitingReply) return;
      attempt.awaitingReply = false;
      this.finishAttempt(attempt, 'needs-close', 'activation-timeout');
    }, ACTIVATION_REPLY_TIMEOUT_MS);
    let postFailed = false;
    try {
      if (!worker || typeof worker.postMessage !== 'function') postFailed = true;
      else worker.postMessage(message);
    } catch {
      postFailed = true;
    }
    if (postFailed && attempt.active) {
      attempt.awaitingReply = false;
      this.finishAttempt(attempt, 'needs-close', 'unsupported');
    }
  }

  private handleActivateResult(attempt: ActiveAttempt, requestId: string, event: unknown): void {
    if (!attempt.active || !attempt.awaitingReply) return;
    const data = eventData(event);
    if (!data || data.type !== PWA_ACTIVATE_RESULT_MESSAGE || data.requestId !== requestId) return;
    this.clearReplyTimer(attempt);
    attempt.awaitingReply = false;
    if (data.protocol !== PWA_UPDATE_PROTOCOL) {
      this.finishAttempt(attempt, 'needs-close', 'unsupported');
      return;
    }
    if (data.ok === true) {
      this.enterReloading(attempt, false);
      return;
    }
    if (data.ok === false) {
      if (data.reason === 'clients-open') {
        this.finishAttempt(attempt, 'needs-close', 'clients-open');
      } else if (data.reason === 'check-failed') {
        this.finishAttempt(attempt, 'refused', 'check-failed');
      } else {
        this.finishAttempt(attempt, 'needs-close', 'unsupported');
      }
      return;
    }
    this.finishAttempt(attempt, 'needs-close', 'unsupported');
  }

  private handleControllerChange(attempt: ActiveAttempt): void {
    if (this.disposed) return;
    if (attempt.active) {
      this.enterReloading(attempt, true);
      return;
    }
    const watch = this.reloadWatch;
    if (watch && watch.attemptId === attempt.id && !watch.reloaded) {
      this.triggerReload(watch);
    }
  }

  private async ordinaryReload(attempt: ActiveAttempt): Promise<void> {
    if (!attempt.active) return;
    this.stopDeadline(attempt);
    if (!this.isOnlineSafe()) {
      this.finishAttempt(attempt, 'failed', 'offline');
      return;
    }
    const proceed = await this.runGuard();
    if (!attempt.active) return;
    if (!proceed) {
      this.abandonAttempt(attempt);
      return;
    }
    this.enterReloading(attempt, true);
  }

  private enterReloading(attempt: ActiveAttempt, reloadNow: boolean): void {
    if (!attempt.active) return;
    attempt.active = false;
    this.stopDeadline(attempt);
    this.clearReplyTimer(attempt);
    this.removeMessageListener(attempt);
    this.removeStateListener(attempt);
    let controllerCleanup = attempt.controllerCleanup;
    attempt.controllerCleanup = null;
    if (reloadNow && controllerCleanup) {
      try {
        controllerCleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
      controllerCleanup = null;
    }
    if (this.activeAttempt === attempt) this.activeAttempt = null;
    this.cancelReloadWatch();
    const watch = this.createReloadWatch(attempt.id, attempt.targetVersion, controllerCleanup);
    this.reloadWatch = watch;
    this.updateSnapshot({
      phase: 'reloading',
      targetVersion: attempt.targetVersion,
      reason: null,
      canRetry: false,
      canRecheck: false,
    });
    this.settleAttempt(attempt);
    if (reloadNow) this.triggerReload(watch);
  }

  private createReloadWatch(
    attemptId: number,
    targetVersion: string,
    controllerCleanup: (() => void) | null,
  ): ReloadWatch {
    const watch: ReloadWatch = {
      attemptId,
      targetVersion,
      target: this.beforeUnloadTarget,
      listener: null,
      cancelHandle: null,
      controllerCleanup,
      reloaded: false,
    };
    const listener = (event: unknown) => this.handleBeforeUnload(watch, event);
    watch.listener = listener;
    if (this.beforeUnloadTarget) {
      try {
        this.beforeUnloadTarget.addEventListener('beforeunload', listener);
      } catch {
        watch.listener = null;
      }
    }
    return watch;
  }

  private handleBeforeUnload(watch: ReloadWatch, event: unknown): void {
    if (this.reloadWatch !== watch || this.disposed) return;
    if (watch.cancelHandle !== null) this.timers.clearTimeout(watch.cancelHandle);
    watch.cancelHandle = this.timers.setTimeout(() => {
      watch.cancelHandle = null;
      if (this.reloadWatch !== watch || this.disposed) return;
      if (this.snapshot.phase !== 'reloading') return;
      if (isBeforeUnloadPrevented(event)) this.failReloadCancelled(watch);
    }, 0);
  }

  private triggerReload(watch: ReloadWatch): void {
    if (this.reloadWatch !== watch || watch.reloaded) return;
    watch.reloaded = true;
    writeAttemptMarker(this.storage, { targetVersion: watch.targetVersion });
    if (watch.controllerCleanup) {
      try {
        watch.controllerCleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
      watch.controllerCleanup = null;
    }
    try {
      this.reloadImpl();
    } catch {
      const target = watch.targetVersion;
      this.cancelReloadWatch();
      this.updateSnapshot({
        phase: 'failed',
        targetVersion: target,
        reason: 'reload-failed',
        canRetry: true,
        canRecheck: false,
      });
    }
  }

  private failReloadCancelled(watch: ReloadWatch): void {
    const target = watch.targetVersion;
    this.cancelReloadWatch();
    this.updateSnapshot({
      phase: 'failed',
      targetVersion: target,
      reason: 'unload-cancelled',
      canRetry: true,
      canRecheck: false,
    });
  }

  private cleanupReloadWatch(watch: ReloadWatch): void {
    if (watch.cancelHandle !== null) {
      this.timers.clearTimeout(watch.cancelHandle);
      watch.cancelHandle = null;
    }
    if (watch.listener && watch.target) {
      try {
        watch.target.removeEventListener('beforeunload', watch.listener);
      } catch {
        // Слушатель мог быть уже снят.
      }
      watch.listener = null;
    }
    if (watch.controllerCleanup) {
      try {
        watch.controllerCleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
      watch.controllerCleanup = null;
    }
    if (this.reloadWatch === watch) this.reloadWatch = null;
  }

  private cancelReloadWatch(): void {
    if (this.reloadWatch) this.cleanupReloadWatch(this.reloadWatch);
  }

  private cancelCleanup(): void {
    this.cleanupSequence += 1;
    this.cleanupToken = 0;
    if (this.cleanupTimer !== null) {
      this.timers.clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.cleanupListener) {
      const cleanup = this.cleanupListener;
      this.cleanupListener = null;
      try {
        cleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
    }
  }

  private startCleanup(): void {
    this.cancelCleanup();
    const token = this.cleanupSequence;
    this.cleanupToken = token;
    this.updateSnapshot({ cleanup: 'pending' });
    void this.executeCleanup(token);
  }

  private finishCleanup(token: number, status: 'cleaned' | 'deferred'): void {
    if (this.cleanupToken !== token) return;
    this.cleanupToken = 0;
    if (this.cleanupTimer !== null) {
      this.timers.clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.cleanupListener) {
      const cleanup = this.cleanupListener;
      this.cleanupListener = null;
      try {
        cleanup();
      } catch {
        // Слушатель мог быть уже снят.
      }
    }
    this.updateSnapshot({ cleanup: status });
  }

  private async executeCleanup(token: number): Promise<void> {
    try {
      const sw = this.serviceWorker;
      if (!sw || typeof sw.addEventListener !== 'function') {
        this.finishCleanup(token, 'deferred');
        return;
      }
      const registration = await this.resolveRegistration(sw);
      if (this.cleanupToken !== token || this.disposed) return;
      const worker = sw.controller ?? registration?.active ?? null;
      if (!worker || typeof worker.postMessage !== 'function') {
        this.finishCleanup(token, 'deferred');
        return;
      }
      const requestId = this.newRequestId();
      const message = {
        type: PWA_CLEANUP_MESSAGE,
        protocol: PWA_UPDATE_PROTOCOL,
        requestId,
        buildId: this.currentBuild,
      };
      const onMessage = (event: unknown) => {
        if (this.cleanupToken !== token) return;
        const data = eventData(event);
        if (!data || data.type !== PWA_CLEANUP_RESULT_MESSAGE || data.requestId !== requestId) return;
        if (data.protocol !== PWA_UPDATE_PROTOCOL || data.ok !== true) {
          this.finishCleanup(token, 'deferred');
          return;
        }
        this.finishCleanup(token, 'cleaned');
      };
      try {
        sw.addEventListener('message', onMessage);
        this.cleanupListener = () => {
          try {
            sw.removeEventListener('message', onMessage);
          } catch {
            // Слушатель мог быть уже снят.
          }
        };
      } catch {
        this.finishCleanup(token, 'deferred');
        return;
      }
      this.cleanupTimer = this.timers.setTimeout(() => {
        this.cleanupTimer = null;
        this.finishCleanup(token, 'deferred');
      }, CLEANUP_REPLY_TIMEOUT_MS);
      try {
        worker.postMessage(message);
      } catch {
        this.finishCleanup(token, 'deferred');
      }
    } catch {
      this.finishCleanup(token, 'deferred');
    }
  }

  private async verifyAfterLocalConfirmation(targetVersion: string): Promise<void> {
    const freshVersion = await this.safeCheckVersion();
    if (this.disposed || this.snapshot.phase !== 'verifying' || this.snapshot.targetVersion !== targetVersion) {
      return;
    }
    if (freshVersion !== null) {
      clearAttemptMarker(this.storage);
      if (freshVersion === this.currentVersion) {
        this.updateSnapshot({
          phase: 'updated',
          targetVersion,
          reason: null,
          canRetry: false,
          canRecheck: false,
          serverVersion: freshVersion,
        });
      } else {
        this.updateSnapshot({
          phase: 'server-changed',
          targetVersion,
          reason: null,
          canRetry: false,
          canRecheck: false,
          serverVersion: freshVersion,
        });
      }
      return;
    }
    this.updateSnapshot({
      phase: 'updated-unverified',
      targetVersion,
      reason: 'api-unavailable',
      canRetry: false,
      canRecheck: true,
      serverVersion: null,
    });
  }

  private async safeCheckVersion(): Promise<string | null> {
    try {
      const result = await this.versionCheck();
      if (!result || result.fresh !== true) return null;
      return typeof result.serverVersion === 'string' && result.serverVersion.length > 0
        ? result.serverVersion
        : null;
    } catch {
      return null;
    }
  }
}

export function createPwaUpdater(deps: PwaUpdaterDependencies = {}): PwaUpdaterController {
  return new PwaUpdaterController(deps);
}
