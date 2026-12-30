import { useEffect, useEffectEvent } from 'react';
import { idSchema } from './contracts';
import { detail, type Card } from './notification-feed';
import { useAppRouter } from './routing/app-router';

export function cardId(hash: string) {
  if (!hash.startsWith('#card=')) return;
  const result = idSchema.safeParse(hash.slice(6));
  return result.success ? result.data : undefined;
}

// Центр монтируется только в разблокированном сеансе.
export function useChannelCard(panel: boolean, open: (card: Card) => void, unavailable: () => void) {
  const { hash, replace, path, search } = useAppRouter();
  const show = useEffectEvent(open);
  const fail = useEffectEvent(unavailable);
  useEffect(() => {
    if (panel || path !== '/notifications' || !hash.startsWith('#card=')) return;
    let active = true;
    const id = cardId(hash);
    function finish(card?: Card) {
      if (!active || window.location.hash !== hash || !navigator.onLine) return;
      active = false;
      replace(path + search);
      if (card && card.id === id) show(card);
      else fail();
    }
    function load() {
      if (!navigator.onLine) return;
      if (!id) return finish();
      void detail(id).then(finish, () => finish());
    }
    load();
    window.addEventListener('online', load);
    return () => {
      active = false;
      window.removeEventListener('online', load);
    };
  }, [panel, path, search, hash, replace]);
}
