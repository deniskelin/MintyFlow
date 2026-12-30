import { channelRu as t } from './channel-connections-ru';
import { settingsRu } from './settings-ru';
import type { Editor } from './notification-matrix';
import './channel-connections.css';

export function ChannelRules({ editor }: { editor: Editor }) {
  const labels = settingsRu.notifications;
  return (['email', 'push'] as const).map((channel) => {
    const scope = { channel };
    const { quiet, privacy } = editor.get(scope);
    const name = labels.channels[channel];
    const standard = channel === 'email' && (privacy === 'standard' || privacy === 'detailed');
    return (
      <details key={channel}>
        <summary>
          {name} · {t.quiet}
        </summary>
        <div className="notify-row">
          <label>
            <input
              type="checkbox"
              checked={!!quiet}
              onChange={(e) =>
                editor.change(scope, { quiet: e.target.checked ? { start: '22:00', end: '08:00' } : null })
              }
            />
            {t.quiet} · {name}
          </label>
          {quiet &&
            (['start', 'end'] as const).map((field) => (
              <label key={field}>
                {labels[field]} · {name}
                <input
                  type="time"
                  required
                  value={quiet[field]}
                  aria-invalid={quiet.start === quiet.end}
                  onChange={(e) => editor.change(scope, { quiet: { ...quiet, [field]: e.target.value } })}
                />
              </label>
            ))}
          {quiet && quiet.start === quiet.end && <p role="alert">{labels.same}</p>}
        </div>
        {channel === 'email' ? (
          <label>
            {t.format}
            <select
              value={standard ? 'standard' : 'minimal'}
              onChange={(e) =>
                editor.change(scope, {
                  privacy: e.target.value === 'standard' ? 'standard' : 'minimal',
                  details: null,
                })
              }
            >
              <option value="minimal">{labels.levels.minimal}</option>
              <option value="standard">{t.type}</option>
            </select>
          </label>
        ) : (
          <p>{t.push}</p>
        )}
        <p>
          {t.preview} · {standard ? t.standard : t.minimal}
        </p>
      </details>
    );
  });
}
