import { activeAuditFilterCount, hasAuditFilters, periodFromPicker } from '../audit-journal';
import { PeriodPicker } from '../date-picker';
import { formatPeriod } from '../period';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { userTimezone } from '../timezone';
import { journalRu } from './journal-ru';
import {
  actorFilterLabel,
  categoryLabel,
  deviceFilterLabel,
  portfolioName,
  resultLabel,
  targetTypeFilterLabel,
} from './labels';
import type { JournalController } from './useJournal';
import './journal-filters.css';

function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" strokeLinecap="round" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M4 6h16M7 12h10M10 18h4" strokeLinecap="round" />
    </svg>
  );
}

export function JournalToolbar({ journal }: { journal: JournalController }) {
  const {
    filters,
    data,
    portfolios,
    devices,
    actors,
    targetTypes,
    retentionDays,
    searchText,
    panelOpen,
    busy,
    exporting,
    exportError,
    filterButtonRef,
    allTime,
    periodValue,
  } = journal;
  const filterCount = activeAuditFilterCount(filters);
  const hasActive = hasAuditFilters(filters);
  const periodLabel = filters.period ? formatPeriod(filters.period) : ru.presetAllTime;
  const retentionLabel =
    retentionDays && retentionDays > 0
      ? journalRu.retentionDays.replace('{days}', String(retentionDays))
      : journalRu.retentionForever;
  const chips: { key: string; text: string; remove: () => void }[] = [
    ...filters.categories.map((value) => ({
      key: 'category:' + value,
      text: ru.adminPanel.category + ': ' + categoryLabel(value),
      remove: () =>
        journal.updateFilters({ ...filters, categories: filters.categories.filter((item) => item !== value) }),
    })),
    ...filters.portfolios.map((value) => ({
      key: 'portfolio:' + value,
      text: ru.adminPanel.portfolioFilter + ': ' + portfolioName(portfolios, value),
      remove: () =>
        journal.updateFilters({ ...filters, portfolios: filters.portfolios.filter((item) => item !== value) }),
    })),
    ...filters.devices.map((value) => ({
      key: 'device:' + value,
      text: ru.adminPanel.deviceFilter + ': ' + deviceFilterLabel(devices, value),
      remove: () =>
        journal.updateFilters({ ...filters, devices: filters.devices.filter((item) => item !== value) }),
    })),
    ...filters.results.map((value) => ({
      key: 'result:' + value,
      text: ru.adminPanel.resultFilter + ': ' + resultLabel(value),
      remove: () =>
        journal.updateFilters({ ...filters, results: filters.results.filter((item) => item !== value) }),
    })),
    ...filters.actors.map((value) => ({
      key: 'actor:' + value,
      text: journalRu.actorFilter + ': ' + actorFilterLabel(actors, value),
      remove: () => journal.updateFilters({ ...filters, actors: filters.actors.filter((item) => item !== value) }),
    })),
    ...filters.targetTypes.map((value) => ({
      key: 'targetType:' + value,
      text: journalRu.targetTypeFilter + ': ' + targetTypeFilterLabel(targetTypes, value),
      remove: () =>
        journal.updateFilters({
          ...filters,
          targetTypes: filters.targetTypes.filter((item) => item !== value),
        }),
    })),
  ];

  return (
    <div className="journal-toolbar" role="search" aria-label={ru.adminPanel.filters}>
      <div className="journal-toolbar-row">
        <PeriodPicker
          editable
          value={periodValue}
          onApply={(next) =>
            journal.updateFilters({ ...filters, period: periodFromPicker(next, data?.availableRange) })
          }
          onReset={() => journal.updateFilters({ ...filters, period: null })}
          canReset={filters.period !== null}
          ariaLabel={ru.period}
          placeholder={ru.presetAllTime}
          allowAllTime
          allTime={allTime}
          allTimeSelected={filters.period === null}
        />
        <label className="journal-search">
          <SearchIcon />
          <span className="visually-hidden">{ru.adminPanel.searchJournal}</span>
          <input
            className="journal-control"
            type="search"
            value={searchText}
            placeholder={ru.adminPanel.searchJournalPlaceholder}
            maxLength={200}
            onChange={(event) => journal.changeSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              journal.submitSearch();
            }}
          />
        </label>
        <button
          ref={filterButtonRef}
          type="button"
          className="journal-button journal-button-secondary journal-filters-button"
          aria-expanded={panelOpen}
          aria-controls="journal-filters-panel"
          aria-haspopup="dialog"
          onClick={journal.toggleFilters}
        >
          <FilterIcon />
          <span>{ru.adminPanel.filtersButton}</span>
          {filterCount > 0 && <span className="journal-filter-count">{filterCount}</span>}
        </button>
        <button
          type="button"
          className="journal-button journal-button-secondary journal-refresh"
          disabled={busy}
          aria-busy={busy}
          aria-label={busy ? ru.adminPanel.refreshing : ru.adminPanel.refresh}
          onClick={() => void journal.refresh()}
        >
          <span className="journal-spinner" aria-hidden="true" />
          <span>{ru.adminPanel.refresh}</span>
        </button>
        <details className="journal-export">
          <summary className="journal-button journal-button-secondary journal-export-toggle">
            {journalRu.exportButton}
          </summary>
          <div className="journal-export-panel">
            <p>{journalRu.exportScope.replace('{count}', String(data?.total ?? 0))}</p>
            <p className="journal-export-meta">
              {journalRu.period}: {periodLabel} · {settingsRu.journalUi.timezone}: {userTimezone()}
            </p>
            <p className="journal-export-meta">{retentionLabel}</p>
            <p className="journal-export-warning">{journalRu.exportWarning}</p>
            <div className="journal-export-actions">
              <button
                type="button"
                className="journal-button journal-button-primary"
                disabled={exporting || busy}
                onClick={() => void journal.exportJournal('csv')}
              >
                {exporting ? journalRu.exportPreparing : journalRu.exportCsv}
              </button>
              <button
                type="button"
                className="journal-button journal-button-secondary"
                disabled={exporting || busy}
                onClick={() => void journal.exportJournal('json')}
              >
                {exporting ? journalRu.exportPreparing : journalRu.exportJson}
              </button>
            </div>
          </div>
        </details>
      </div>
      {exportError && (
        <p className="error journal-export-error" role="alert">
          {exportError}
        </p>
      )}
      {hasActive && (
        <div className="journal-active-filters">
          {chips.map((chip) => (
            <span key={chip.key} className="journal-chip">
              {chip.text}
              <button
                type="button"
                aria-label={ru.adminPanel.removeFilter + ': ' + chip.text}
                onClick={chip.remove}
              >
                ×
              </button>
            </span>
          ))}
          <button type="button" className="plain journal-reset-all" onClick={journal.resetFilters}>
            {ru.adminPanel.resetFilters}
          </button>
        </div>
      )}
    </div>
  );
}
