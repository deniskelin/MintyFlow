import { cardRu as text } from './card-ru';
import { useState } from 'react';
import { cardTemplateSchema } from '@mintyflow/contracts';
import type { Account } from './account-shared';
import { applyCardTemplate } from './card-summary';
import { useHomeContext } from './home-context';
import { portfolioClient } from './portfolio-client';
import { loanInputRu as copy } from './loan-input-ru';
import { offlineRuntimeMeta } from './offline';

export function CardTemplates({
  card,
  portfolioId,
  reload,
}: {
  card: Account;
  portfolioId: string;
  reload: () => void;
}) {
  const { preferences, patchPreferences } = useHomeContext();
  const templates = preferences.cardTemplates ?? [];
  const [name, setName] = useState('');
  const [message, tell] = useState('');
  const [busy, wait] = useState(false);
  if (offlineRuntimeMeta() || (!card.credit && !templates.length)) return null;
  function save() {
    const result = cardTemplateSchema.safeParse({ ...card.credit, name });
    if (!result.success) return tell(text.invalid);
    if (templates.some((t) => t.name === result.data.name)) return tell(copy.duplicate);
    if (templates.length >= 64) return tell(copy.limit);
    patchPreferences({ cardTemplates: [...templates, result.data] });
    setName('');
    tell(copy.saved);
  }
  async function apply() {
    const template = templates.find((t) => t.name === name);
    if (!template || card.credit) return;
    wait(true);
    try {
      await portfolioClient.saveCredit(
        portfolioId,
        card.id,
        applyCardTemplate(template, card.opening, card.creditRevision),
      );
      setName('');
      tell(text.saved);
      reload();
    } catch (e) {
      tell((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary>{text.templates}</summary>
      {card.credit ? (
        <>
          <p>{text.about}</p>
          <label>
            {copy.templateName}
            <input maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="secondary" disabled={!name.trim()} onClick={save}>
            {copy.save}
          </button>
          {templates.map((t) => (
            <div className="line" key={t.name}>
              {t.name}
              <button
                className="plain"
                aria-label={copy.deleteLabel + t.name}
                onClick={() => {
                  patchPreferences({ cardTemplates: templates.filter((row) => row.name !== t.name) });
                  tell(copy.deleted);
                }}
              >
                {copy.remove}
              </button>
            </div>
          ))}
        </>
      ) : (
        <>
          <p>{text.applyHint}</p>
          <label>
            {text.template}
            <select value={name} onChange={(e) => setName(e.target.value)}>
              <option value="">{text.select}</option>
              {templates.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </label>
          <button disabled={busy || !name} onClick={apply}>
            {text.apply}
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
