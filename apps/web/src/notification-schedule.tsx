import { useState } from 'react';
import { settingsRu } from './settings-ru';
import { localMinute, morning, pauseInstant, type Scope, type Values } from './notification-preferences';
import type { Editor } from './notification-matrix';

const t = settingsRu.notifications;
const telegram = { channel: 'telegram' } as const;

function Quiet({ scope, editor }: { scope: Scope; editor: Editor }) {
  const quiet = editor.get(scope).quiet;
  const name = scope.channel ? t.telegramQuiet : t.quiet;
  return (
    <div className="notify-row">
      <label>
        <input
          type="checkbox"
          checked={!!quiet}
          onChange={(e) =>
            editor.change(scope, { quiet: e.target.checked ? { start: '22:00', end: '08:00' } : null })
          }
        />
        {name}
      </label>
      {quiet &&
        (['start', 'end'] as const).map((field) => (
          <label key={field}>
            {t[field]}
            <input
              aria-label={name + ' · ' + t[field]}
              required
              type="time"
              value={quiet[field]}
              onChange={(e) => editor.change(scope, { quiet: { ...quiet, [field]: e.target.value } })}
            />
          </label>
        ))}
      {quiet && quiet.start === quiet.end && (
        <p role="alert" className="error">
          {t.same}
        </p>
      )}
    </div>
  );
}
export function Schedule({ editor, timezone }: { editor: Editor; timezone: string }) {
  const [custom, setCustom] = useState(false);
  const pause = editor.get({}).pause;
  const active = pause === 'indefinite' || (pause && Date.parse(pause) > Date.now());
  function select(value: string) {
    const now = new Date();
    setCustom(value === 'custom');
    if (value === 'custom') return;
    if (value === 'indefinite') editor.change({}, { pause: value });
    else if (value === 'tomorrow' || value === 'monday')
      editor.change({}, { pause: pauseInstant(morning(now, timezone, value === 'monday'), timezone) });
    else editor.change({}, { pause: new Date(now.getTime() + Number(value) * 60000).toISOString() });
  }
  return (
    <details>
      <summary>
        {t.schedule} · {timezone}
      </summary>
      <p>{t.quietHint}</p>
      <Quiet editor={editor} scope={{}} />
      <Quiet editor={editor} scope={telegram} />
      <div className="notify-row">
        <label>
          {t.pause}
          <select value="" onChange={(e) => select(e.target.value)}>
            <option disabled value="">
              —
            </option>
            <option value="15">{t.minutes}</option>
            <option value="60">{t.hour}</option>
            <option value="240">{t.hours}</option>
            {(['tomorrow', 'monday', 'custom', 'indefinite'] as const).map((value) => (
              <option key={value} value={value}>
                {t[value]}
              </option>
            ))}
          </select>
        </label>
        {custom && (
          <label>
            {t.futureTime}
            <input
              required
              type="datetime-local"
              min={localMinute(new Date(Date.now() + 60000), timezone)}
              onChange={(e) => editor.change({}, { pause: pauseInstant(e.target.value, timezone) || null })}
            />
          </label>
        )}
        {active && pause && (
          <>
            <span>
              {pause === 'indefinite'
                ? t.indefinite
                : t.until + ' ' + localMinute(new Date(pause), timezone).replace('T', ' ')}
            </span>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setCustom(false);
                editor.change({}, { pause: null });
              }}
            >
              {t.resume}
            </button>
          </>
        )}
      </div>
    </details>
  );
}
export function Privacy({ editor }: { editor: Editor }) {
  const { privacy, details } = editor.get(telegram);
  const chosen = details ?? [];
  const level = privacy ?? 'minimal';
  return (
    <details>
      <summary>
        {t.privacy} · {t.levels[level]}
      </summary>
      <label>
        {t.privacy}
        <select
          value={level}
          onChange={(e) => {
            const value = e.target.value;
            if (value === 'minimal' || value === 'standard' || value === 'detailed')
              editor.change(telegram, { privacy: value });
          }}
        >
          {Object.entries(t.levels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {level === 'detailed' && (
        <div className="notify-row">
          {(Object.keys(t.details) as NonNullable<Values['details']>).map((field) => (
            <label key={field}>
              <input
                type="checkbox"
                checked={chosen.includes(field)}
                onChange={(e) =>
                  editor.change(telegram, {
                    details: e.target.checked ? [...chosen, field] : chosen.filter((item) => item !== field),
                  })
                }
              />
              {t.details[field]}
            </label>
          ))}
        </div>
      )}
      <p>
        {t.example} ·{' '}
        {level === 'minimal'
          ? t.minimal
          : [t.standard, ...(level === 'detailed' ? chosen.map((field) => t.samples[field]) : [])].join(' · ')}
      </p>
      <p>{t.personal}</p>
    </details>
  );
}
