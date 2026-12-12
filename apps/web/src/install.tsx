import { useEffect, useState } from 'react';
import { ru } from './ru';

type InstallEvent = Event & { prompt(): Promise<{ outcome: string }> };

// Событие может прийти до авторизации, когда кнопка ещё не показана.
export function useInstall() {
  const [pending, setPending] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(matchMedia('(display-mode: standalone)').matches);
  const [showSteps, setShowSteps] = useState(false);

  useEffect(() => {
    function ready(event: Event) {
      event.preventDefault();
      setPending(event as InstallEvent);
    }
    function done() {
      setInstalled(true);
    }
    window.addEventListener('beforeinstallprompt', ready);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', ready);
      window.removeEventListener('appinstalled', done);
    };
  }, []);

  if (installed) return null;

  async function install() {
    if (!pending) {
      setShowSteps(!showSteps);
      return;
    }
    setPending(null);
    try {
      const result = await pending.prompt();
      if (result.outcome === 'accepted') setInstalled(true);
    } catch {
      setShowSteps(true);
    }
  }

  return (
    <div className="install">
      <button className="secondary" onClick={install} aria-expanded={pending ? undefined : showSteps}>
        {pending ? ru.install : ru.installGuide}
      </button>
      {showSteps && (
        <div role="status">
          <p>{ru.android}</p>
          <p>{ru.iphone}</p>
        </div>
      )}
    </div>
  );
}
