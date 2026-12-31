import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { settingsRu } from '../settings-ru';
import { tourSteps, type TourStepId } from './tour-steps';

const t = settingsRu.intro.tour;

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function Tour({
  onNavigate,
  onFinish,
}: {
  onNavigate: (step: TourStepId) => void;
  onFinish: (status: 'completed' | 'skipped') => void;
}) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | undefined>();
  const [missing, setMissing] = useState(false);
  const [cardStyle, setCardStyle] = useState<CSSProperties>({});
  const card = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const step = tourSteps[index]!;

  useEffect(() => {
    navigate.current(step.id);
  }, [index, step.id]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    setRect(undefined);
    setMissing(false);
    function measure(element: HTMLElement) {
      if (!cancelled) setRect(element.getBoundingClientRect());
    }
    function locate(attempt = 0) {
      if (cancelled) return;
      const element = document.querySelector<HTMLElement>(step.target);
      if (!element) {
        if (attempt < 24) {
          timer = window.setTimeout(() => locate(attempt + 1), 50);
        } else {
          setMissing(true);
        }
        return;
      }
      element.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
      measure(element);
      requestAnimationFrame(() => measure(element));
    }
    function update() {
      const element = document.querySelector<HTMLElement>(step.target);
      if (element) measure(element);
    }
    locate();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step.target]);

  useEffect(() => {
    const element = card.current;
    if (!element) return;
    if (!element.contains(document.activeElement)) element.focus({ preventScroll: true });
    if (!rect || missing) {
      setCardStyle({});
      return;
    }
    const width = Math.min(340, window.innerWidth - 24);
    const height = element.offsetHeight || 220;
    const gap = 16;
    let top = rect.bottom + gap;
    if (top + height > window.innerHeight - 12) top = rect.top - gap - height;
    if (top < 12) top = clamp((window.innerHeight - height) / 2, 12, window.innerHeight - height - 12);
    const left = clamp(rect.left + rect.width / 2 - width / 2, 12, window.innerWidth - width - 12);
    setCardStyle({ top, left, width });
  }, [rect, missing, index]);

  useEffect(() => {
    return () => {
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    };
  }, []);

  function finish(status: 'completed' | 'skipped') {
    onFinish(status);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return;
    const focusable = [...(card.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])].filter(
      (element) => element.getClientRects().length > 0,
    );
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (!card.current?.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish('skipped');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const copy = t.steps[step.id];
  const progress = t.progress.replace('{current}', String(index + 1)).replace('{total}', String(tourSteps.length));
  const last = index === tourSteps.length - 1;

  return (
    <>
      <div className="tour-blocker" aria-hidden="true" />
      {rect ? (
        <div
          className="tour-highlight"
          aria-hidden="true"
          style={{
            top: rect.top - 6,
            left: rect.left - 6,
            width: rect.width + 12,
            height: rect.height + 12,
          }}
        />
      ) : (
        <div className="tour-shade" aria-hidden="true" />
      )}
      <div
        ref={card}
        className={'tour-card' + (missing ? ' is-missing' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-tour-title"
        tabIndex={-1}
        style={cardStyle}
        onKeyDown={onKeyDown}
      >
        <div className="tour-card-top">
          <small className="tour-progress">{progress}</small>
          <button type="button" className="plain tour-close" aria-label={t.close} onClick={() => finish('skipped')}>
            ×
          </button>
        </div>
        <h2 id="onboarding-tour-title">{copy.title}</h2>
        <p>{copy.description}</p>
        <div className="tour-card-actions">
          <button type="button" className="plain" onClick={() => finish('skipped')}>
            {t.skip}
          </button>
          <span className="tour-card-nav">
            {index > 0 && (
              <button type="button" className="secondary" onClick={() => setIndex(index - 1)}>
                {t.back}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (last) finish('completed');
                else setIndex(index + 1);
              }}
            >
              {last ? t.finish : t.next}
            </button>
          </span>
        </div>
      </div>
    </>
  );
}
