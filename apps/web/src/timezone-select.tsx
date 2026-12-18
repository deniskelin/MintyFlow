import { timezoneGroups } from './timezone';

export function TimezoneSelect({ value }: { value: string }) {
  return (
    <select name="timezone" defaultValue={value} required>
      {timezoneGroups(value).map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
