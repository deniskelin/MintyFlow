import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { formValues } from './api';
import { accountsRu } from './accounts-ru';
import { isAppearancePickerTarget, isFormDirty, kopecks, rubles } from './finance';
import { IconPicker, useAppearance } from './icon-picker';
import { MoneyInput } from './money-input';
import { offlineRuntimeSnapshot } from './offline';
import { offlineBlocked } from './offline-capability';
import { portfolioClient } from './portfolio-client';
import { Lifecycle } from './overview';
import { ru } from './ru';
import { useAppRouter } from './routing/app-router';
import type { Portfolio } from './workspace';

export function PortfolioSettingsScreen({
  item,
  reload,
}: {
  item: Portfolio;
  reload: (id?: string) => Promise<unknown>;
}) {
  const router = useAppRouter();
  const appearance = useAppearance(item, true, 'portfolio');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const blocked = offlineBlocked('updatePortfolio', !!offlineRuntimeSnapshot());
  const editable = item.role !== 'VIEWER' && !item.archived;

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    router.setDirty(isFormDirty(dirty, appearance.changed) && !busy);
  }, [dirty, appearance.changed, busy, router.setDirty]);
  useEffect(
    () => () => {
      router.setDirty(false);
    },
    [router.setDirty],
  );

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || blocked || !editable) return;
    const fields = formValues(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const body = { ...fields, ...appearance.fields, minimum: kopecks(String(fields.minimum)) };
      await portfolioClient.updatePortfolio(item.id, body);
      appearance.remember();
      router.setDirty(false);
      await reload(item.id);
      router.replace(`/accounts/${item.id}`);
    } catch (e) {
      setError(e instanceof TypeError ? ru.connectionError : (e as Error).message);
      setBusy(false);
    }
  }

  if (!editable) return <p role="status">{ru.denied}</p>;

  return (
    <section className="sheet modal-screen" aria-labelledby="portfolio-settings-title">
      <h1 id="portfolio-settings-title" tabIndex={-1} ref={heading}>
        {accountsRu.settings}
      </h1>
      <form
        className="modal-form"
        onChange={(event) => {
          if (isAppearancePickerTarget(event.target)) return;
          setDirty(true);
          setError('');
        }}
        onSubmit={(event) => void save(event)}
      >
        <label>
          {accountsRu.portfolioName}
          <input name="name" required maxLength={80} defaultValue={item.name} />
        </label>
        <label>
          {ru.minimum}
          <MoneyInput name="minimum" required defaultValue={rubles(item.minimum, false)} />
        </label>
        <small>{accountsRu.minimumHint}</small>
        <IconPicker value={appearance} label={accountsRu.portfolioIcon} />
        {blocked && <p role="status">{ru.offlineUnavailable}</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button disabled={busy || blocked} title={blocked ? ru.offlineUnavailable : undefined}>
            {ru.save}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => router.navigate(`/accounts/${item.id}`)}
          >
            {ru.cancel}
          </button>
        </div>
      </form>
      <div className="modal-danger">
        <Lifecycle
          item={item}
          reload={(id) => {
            void reload(id);
          }}
        />
      </div>
    </section>
  );
}
