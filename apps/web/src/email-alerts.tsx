import { useEffect, useState } from 'react';
import { emailViewSchema, emailKinds, emailLabels, type EmailView, type EmailKind } from './contracts';
import { parseResponse } from './api';

async function settings(body?: object) {
  const response = await fetch(
    '/api/email-alerts',
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30000),
        }
      : {},
  );
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'Слишком много попыток. Повторите через минуту.'
        : response.status === 400
          ? 'Проверьте код или запросите новый.'
          : 'Не удалось обновить настройки почты.',
    );
  return parseResponse(response, emailViewSchema);
}

export function EmailAlerts() {
  const [view, setView] = useState<EmailView>();
  const [events, setEvents] = useState<EmailKind[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    void settings()
      .then((data) => {
        if (active) {
          setView(data);
          setEvents(data.events);
        }
      })
      .catch(() => {
        if (active) setMessage('Не удалось загрузить настройки почты.');
      });
    return () => {
      active = false;
    };
  }, []);
  if (!view) return message ? <p role="status">{message}</p> : null;
  if (!view.available && !view.events.length) return null;
  async function save(action: 'request' | 'save', chosen = events) {
    setBusy(true);
    setMessage('');
    try {
      const data = await settings(action === 'request' ? { action } : { action, events: chosen, code });
      setView(data);
      setCode('');
      if (action === 'save') setEvents(data.events);
      setMessage(
        action === 'request'
          ? 'Код отправлен на почту. Он действует 10 минут.'
          : data.events.length
            ? 'Настройки сохранены.'
            : 'Письма отключены.',
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Ошибка соединения.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mail-alerts">
      <summary>Уведомления по почте · {view.events.length ? 'включены' : 'выключены'}</summary>
      <p>
        Письма содержат тип события и название портфеля. Для каждого события придёт не больше одного письма в день
        по каждому портфелю.
      </p>
      {view.available ? (
        <fieldset disabled={busy}>
          <legend>События</legend>
          {emailKinds.map((kind) => (
            <label key={kind}>
              <input
                type="checkbox"
                checked={events.includes(kind)}
                onChange={(e) => setEvents(e.target.checked ? [...events, kind] : events.filter((k) => k !== kind))}
              />
              {emailLabels[kind]}
            </label>
          ))}
          {!view.verified && (
            <>
              <button type="button" className="secondary" onClick={() => void save('request')}>
                Получить код на почту
              </button>
              <label>
                Код из письма
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            </>
          )}
          <button
            type="button"
            disabled={!events.length || (!view.verified && code.length !== 8)}
            onClick={() => void save('save')}
          >
            Сохранить подписку
          </button>
        </fieldset>
      ) : (
        <p>Почтовый сервис недоступен.</p>
      )}
      {!!view.events.length && (
        <button type="button" className="secondary" disabled={busy} onClick={() => void save('save', [])}>
          Отключить письма
        </button>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
