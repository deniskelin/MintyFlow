import { ru } from './ru';

export function SkipLink() {
  return (
    <a
      className="skip-link"
      href="#workspace-content"
      onClick={(event) => {
        event.preventDefault();
        const target = document.getElementById('workspace-content');
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'start' });
      }}
    >
      {ru.skipContent}
    </a>
  );
}
