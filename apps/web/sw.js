// Параметры shell добавляются во время сборки.
const prefix = 'mintyflow-shell-';
const cacheName = prefix + shell.version;
const buildId = shell.version.slice(0, 8);
const isIconLibrary = (path) => path.startsWith('/assets/lucide-library-');
const PROTOCOL = 1;
const ACTIVATE = 'mintyflow.activate';
const ACTIVATE_RESULT = 'mintyflow.activate-result';
const CLEANUP = 'mintyflow.cleanup';
const CLEANUP_RESULT = 'mintyflow.cleanup-result';
const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0;
const isShellCache = (name) => name.startsWith(prefix);

function respond(source, payload) {
  if (!source || typeof source.postMessage !== 'function') return false;
  try {
    source.postMessage(payload);
    return true;
  } catch {
    return false;
  }
}

async function handleActivate(event) {
  const source = event.source;
  if (!source || typeof source !== 'object') return;
  const data = event.data;
  const requestId = isNonEmptyString(data.requestId) ? data.requestId : null;
  if (!requestId) return;
  const reply = (ok, reason) => {
    const payload = { type: ACTIVATE_RESULT, protocol: PROTOCOL, requestId, ok };
    if (reason) payload.reason = reason;
    respond(source, payload);
  };
  if (data.protocol !== PROTOCOL) {
    reply(false, 'unsupported');
    return;
  }
  if (!isNonEmptyString(source.id)) {
    reply(false, 'check-failed');
    return;
  }
  let clients;
  try {
    clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  } catch {
    reply(false, 'check-failed');
    return;
  }
  if (!Array.isArray(clients) || clients.some((client) => !client || !isNonEmptyString(client.id))) {
    reply(false, 'check-failed');
    return;
  }
  if (clients.some((client) => client.id !== source.id)) {
    reply(false, 'clients-open');
    return;
  }
  // Ответ должен уйти до skipWaiting(); между проверкой clients и skipWaiting нет await.
  reply(true);
  const skip = self.skipWaiting();
  if (skip && typeof skip.catch === 'function') skip.catch(() => {});
}

async function handleCleanup(event) {
  const source = event.source;
  if (!source || typeof source !== 'object') return;
  const data = event.data;
  const requestId = isNonEmptyString(data.requestId) ? data.requestId : null;
  if (!requestId) return;
  const reply = (ok, reason) => {
    const payload = { type: CLEANUP_RESULT, protocol: PROTOCOL, requestId, ok };
    if (reason) payload.reason = reason;
    respond(source, payload);
  };
  if (data.protocol !== PROTOCOL) {
    reply(false, 'unsupported');
    return;
  }
  if (!isNonEmptyString(source.id)) {
    reply(false, 'check-failed');
    return;
  }
  if (!isNonEmptyString(data.buildId) || data.buildId !== buildId) {
    reply(false, 'unsupported');
    return;
  }
  let clients;
  try {
    clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  } catch {
    reply(false, 'check-failed');
    return;
  }
  if (!Array.isArray(clients) || clients.some((client) => !client || !isNonEmptyString(client.id))) {
    reply(false, 'check-failed');
    return;
  }
  if (clients.some((client) => client.id !== source.id)) {
    reply(false, 'clients-open');
    return;
  }
  try {
    const names = await caches.keys();
    if (!Array.isArray(names)) {
      reply(false, 'check-failed');
      return;
    }
    for (const name of names) {
      if (isShellCache(name) && name !== cacheName) await caches.delete(name);
    }
  } catch {
    reply(false, 'check-failed');
    return;
  }
  reply(true);
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  let task;
  if (data.type === ACTIVATE) task = handleActivate(event);
  else if (data.type === CLEANUP) task = handleCleanup(event);
  else return;
  if (typeof event.waitUntil === 'function') event.waitUntil(task);
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(cacheName).then((cache) =>
      cache.addAll(
        ['/', ...shell.assets.filter((path) => !isIconLibrary(path))].map(
          (url) =>
            new Request(url, {
              credentials: 'omit',
              cache: 'reload',
            }),
        ),
      ),
    ),
  );
});

async function cleanupOnActivate() {
  let names;
  try {
    names = await caches.keys();
  } catch {
    return false;
  }
  if (!Array.isArray(names)) return false;
  const oldNames = names.filter((name) => isShellCache(name) && name !== cacheName);
  if (oldNames.length === 0) return true;
  let windows;
  try {
    windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  } catch {
    return false;
  }
  if (!Array.isArray(windows) || windows.length > 0) return false;
  try {
    for (const name of oldNames) await caches.delete(name);
    return true;
  } catch {
    return false;
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      let safeToClaim = false;
      try {
        safeToClaim = await cleanupOnActivate();
      } catch {
        // При ошибке проверки старые кэши сохраняются, а clients.claim не вызывается.
      }
      if (!safeToClaim) return;
      try {
        await self.clients.claim();
      } catch {
        // Захват клиентов не критичен для работы обновления.
      }
    })(),
  );
});

async function navigate(request) {
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(6000) });
    if (response.status < 500) return response;
  } catch {
    // При недоступности сервера оболочка покажет экран восстановления связи.
  }
  return (await caches.match('/', { cacheName })) || Response.error();
}

async function matchOldShell(request) {
  let names;
  try {
    names = await caches.keys();
  } catch {
    return undefined;
  }
  if (!Array.isArray(names)) return undefined;
  for (const name of names) {
    if (!isShellCache(name) || name === cacheName) continue;
    try {
      const hit = await caches.match(request, { cacheName: name });
      if (hit) return hit;
    } catch {
      // Повреждённый или недоступный старый кэш не мешает проверить остальные.
    }
  }
  return undefined;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/')
  )
    return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
  } else if (shell.assets.includes(url.pathname) && !url.search) {
    event.respondWith(
      caches.match(request, { cacheName }).then(async (hit) => {
        if (hit) return hit;
        const response = await fetch(request);
        if (
          isIconLibrary(url.pathname) &&
          response.ok &&
          response.headers.get('content-type')?.includes('javascript')
        ) {
          try {
            const cache = await caches.open(cacheName);
            await cache.put(request, response.clone());
          } catch {
            // Отсутствие места в кэше не мешает загрузить значки по сети.
          }
        }
        return response;
      }),
    );
  } else {
    event.respondWith(
      (async () => {
        const oldShellAsset = await matchOldShell(request);
        if (oldShellAsset) return oldShellAsset;
        return fetch(request);
      })(),
    );
  }
});

function pushCardId(value) {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value : null;
}

self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    // Для неизвестной версии сообщения доступен только центр.
  }
  const test = payload?.test === true;
  event.waitUntil(
    self.registration.showNotification('MintyFlow', {
      body: test ? 'Проверка уведомлений MintyFlow' : 'В MintyFlow есть важное уведомление',
      data: { notificationId: test ? null : pushCardId(payload?.notificationId) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const id = pushCardId(event.notification.data?.notificationId);
  // Центр проверит текущий сеанс и доступ. Открытые формы не перенаправляем.
  event.waitUntil(self.clients.openWindow(id ? '/notifications#card=' + id : '/notifications'));
});
