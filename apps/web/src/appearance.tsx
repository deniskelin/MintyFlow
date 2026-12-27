import { accountsRu } from './accounts-ru';
import { paletteIdSchema, type Preferences } from '@mintyflow/contracts';
import { useHomeContext } from './home-context';
import { dashboardRu as text } from './dashboard-ru';
import { themes } from './theme';
import './appearance.css';

export function Appearance() {
  const { preferences, patchPreferences } = useHomeContext();
  return (
    <>
      <label>
        {text.homeTheme}
        <select
          value={preferences.theme ?? 'system'}
          onChange={(event) => patchPreferences({ theme: event.target.value as NonNullable<Preferences['theme']> })}
        >
          {Object.entries(text.themes).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="palette-picker">
        <legend>{text.palette}</legend>
        <div>
          {paletteIdSchema.options.map((id) => {
            const selected = (preferences.paletteId ?? 'standard') === id;
            return (
              <label key={id}>
                <input
                  type="radio"
                  name="palette"
                  value={id}
                  checked={selected}
                  onChange={() => patchPreferences({ paletteId: id })}
                />
                <span
                  aria-hidden="true"
                  style={{
                    background:
                      'linear-gradient(120deg, ' +
                      themes[id].light.action +
                      ' 50%, ' +
                      themes[id].dark.action +
                      ' 50%)',
                  }}
                />
                {text.palettes[id]}
              </label>
            );
          })}
        </div>
      </fieldset>{' '}
      <label>
        <input
          type="checkbox"
          checked={!!preferences.compactAccounts}
          onChange={(event) => patchPreferences({ compactAccounts: event.target.checked })}
        />
        {accountsRu.accountList.compact}
      </label>
    </>
  );
}
