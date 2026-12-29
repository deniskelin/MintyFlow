import { Suspense, use, useState, type ReactNode, type ComponentType } from 'react';
import { ru } from './ru';

// Общий промис переживает повторный рендер Suspense. Отказ импорта не должен
// навсегда закрепляться за маршрутом, как у одного экземпляра React.lazy.
export function lazySection<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  fallback: ReactNode = <p role="status">{ru.sectionLoading}</p>,
) {
  function request() {
    return load().catch(() => null);
  }
  let pending: ReturnType<typeof request> | undefined;
  function Content(props: Props) {
    const [, refresh] = useState(0);
    const Section = use((pending ??= request()));
    if (Section) return <Section {...props} />;
    return (
      <div role="alert">
        <p>{ru.sectionFailed}</p>
        <button
          type="button"
          onClick={() => {
            pending = request();
            refresh((attempt) => attempt + 1);
          }}
        >
          {ru.retrySection}
        </button>
      </div>
    );
  }
  return function LazySection(props: Props) {
    return (
      <Suspense fallback={fallback}>
        <Content {...props} />
      </Suspense>
    );
  };
}
