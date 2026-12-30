// Присутствие — подтверждение открытого соединения, а не продление сеанса.
// Ошибки намеренно проглатываются: недоступность сети лишь даёт присутствию истечь.
export async function reportDevicePresence(online: boolean) {
  try {
    await fetch('/api/auth/devices/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ online }),
      keepalive: true,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    /* Присутствие необязательно: его отсутствие лишь даст роли истечь. */
  }
}
