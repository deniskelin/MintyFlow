import type { Editor } from './notification-matrix';
import { activityRu as t } from './activity-ru';

export function ActivityOptions({ editor }: { editor: Editor }) {
  const scope = { category: 'activity' } as const;
  const values = editor.get(scope);
  return (
    <details>
      <summary>{t.title}</summary>
      <p>{t.required}</p>
      <label>
        <input
          type="checkbox"
          checked={!!values.includeOwn}
          onChange={(e) => editor.change(scope, { includeOwn: e.target.checked })}
        />
        {t.own}
      </label>
      <label>
        {t.events}
        <select
          value={values.activityScope ?? 'all'}
          onChange={(e) => {
            const value = e.target.value;
            if (value === 'all' || value === 'important' || value === 'affected')
              editor.change(scope, { activityScope: value });
          }}
        >
          {(['all', 'affected', 'important'] as const).map((k) => (
            <option key={k} value={k}>
              {t[k]}
            </option>
          ))}
        </select>
      </label>
    </details>
  );
}
