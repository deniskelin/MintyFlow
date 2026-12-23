import { useId, type ReactNode } from 'react';

export function AccountGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="account-group" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}
