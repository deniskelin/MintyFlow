// Параметры shell добавляются во время сборки.
const prefix = 'mintyflow-shell-';
const cacheName = prefix + shell.version;
const isIconLibrary = (path) => path.startsWith('/assets/lucide-library-');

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

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
      }
      await self.clients.claim();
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
  }
});
