import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import type { AuditDevice, AuditFilterOption, AuditPortfolio } from '../contracts';
import {
  auditDeviceLabel,
  normalizeAuditFilters,
  splitAuditDevices,
  type AuditFilterState,
  type AuditMatchMode,
} from '../audit-journal';
import { ru } from '../ru';
import { settingsRu } from '../settings-ru';
import { journalRu } from './journal-ru';
import { shortId } from './labels';
import type { JournalController } from './useJournal';
import './journal-filters.css';

const panelId = 'journal-filters-panel';

type ListKey = 'categories' | 'portfolios' | 'devices' | 'results' | 'actors' | 'targetTypes';
type MatchKey = 'categoryMatch' | 'portfolioMatch' | 'deviceMatch' | 'resultMatch';
type SectionKey = 'category' | 'portfolio' | 'device' | 'result' | 'actor' | 'targetType';

type Option = { value: string; label: string; group?: string };

const sectionConfig: Record<
  SectionKey,
  { title: string; list: ListKey; match: MatchKey | null; all: string; matchLabel?: string }
> = {
  category: {
    title: ru.adminPanel.category,
    list: 'categories',
    match: 'categoryMatch',
    all: ru.adminPanel.allCategories,
    matchLabel: ru.adminPanel.categories,
  },
  portfolio: {
    title: ru.adminPanel.portfolioFilter,
    list: 'portfolios',
    match: 'portfolioMatch',
    all: ru.adminPanel.allPortfolios,
    matchLabel: ru.adminPanel.portfoliosFilter,
  },
  device: {
    title: ru.adminPanel.deviceFilter,
    list: 'devices',
    match: 'deviceMatch',
    all: ru.adminPanel.allDevices,
    matchLabel: ru.adminPanel.devicesFilter,
  },
  result: {
    title: ru.adminPanel.resultFilter,
    list: 'results',
    match: 'resultMatch',
    all: ru.adminPanel.allResults,
    matchLabel: ru.adminPanel.resultsFilter,
  },
  actor: {
    title: journalRu.actorFilter,
    list: 'actors',
    match: null,
    all: journalRu.allActors,
  },
  targetType: {
    title: journalRu.targetTypeFilter,
    list: 'targetTypes',
    match: null,
    all: journalRu.allTargetTypes,
  },
};

function CheckList({
  options,
  selected,
  allLabel,
  onToggle,
  onClear,
}: {
  options: Option[];
  selected: string[];
  allLabel: string;
  onToggle: (value: string) => void;
  onClear: () => void;
}) {
  let lastGroup = '';
  return (
    <div className="journal-checklist">
      <label className="journal-check journal-check-all">
        <input type="checkbox" value="" checked={selected.length === 0} onChange={onClear} />
        <span>{allLabel}</span>
      </label>
      {options.map((option) => {
        const groupChanged = !!option.group && option.group !== lastGroup;
        if (groupChanged) lastGroup = option.group!;
        return (
          <div key={option.value}>
            {groupChanged && <div className="journal-check-group">{option.group}</div>}
            <label className="journal-check">
              <input
                type="checkbox"
                value={option.value}
                checked={selected.includes(option.value)}
                onChange={() => onToggle(option.value)}
              />
              <span>{option.label}</span>
            </label>
          </div>
        );
      })}
    </div>
  );
}

function MatchToggle({
  value,
  onChange,
  label,
}: {
  value: AuditMatchMode;
  onChange: (value: AuditMatchMode) => void;
  label: string;
}) {
  return (
    <div className="journal-match">
      <div className="journal-match-toggle" role="group" aria-label={ru.adminPanel.matchLabel + ' ' + label}>
        <button type="button" aria-pressed={value === 'any'} onClick={() => onChange('any')}>
          {ru.adminPanel.matchAny}
        </button>
        <button type="button" aria-pressed={value === 'all'} onClick={() => onChange('all')}>
          {ru.adminPanel.matchAll}
        </button>
      </div>
      <p className="journal-filter-hint">
        {value === 'all' ? ru.adminPanel.matchAllHint : ru.adminPanel.matchAnyHint}
      </p>
    </div>
  );
}

export function JournalFilters({ journal }: { journal: JournalController }) {
  return (
    <AuditFilterPanel
      open={journal.panelOpen}
      anchorRef={journal.filterButtonRef}
      filters={journal.draft}
      onChange={(next) => journal.setDraft(normalizeAuditFilters(next))}
      onApply={journal.applyDraft}
      onReset={journal.resetDraftSelection}
      onClose={journal.closeFilters}
      portfolios={journal.portfolios}
      devices={journal.devices}
      actors={journal.actors}
      targetTypes={journal.targetTypes}
      previewTotal={journal.previewTotal}
      previewBusy={journal.previewBusy}
    />
  );
}

export function AuditFilterPanel({
  open,
  anchorRef,
  filters,
  onChange,
  onApply,
  onReset,
  onClose,
  portfolios,
  devices,
  actors,
  targetTypes,
  previewTotal,
  previewBusy = false,
}: {
  open: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  filters: AuditFilterState;
  onChange: (next: AuditFilterState) => void;
  onApply: () => void;
  onReset: () => void;
  onClose: () => void;
  portfolios: AuditPortfolio[];
  devices: AuditDevice[];
  actors: AuditFilterOption[];
  targetTypes: AuditFilterOption[];
  previewTotal: number | undefined;
  previewBusy?: boolean | undefined;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    right: number;
    width: number;
    maxHeight: number;
  }>();
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({
    category: true,
    portfolio: false,
    device: false,
    result: false,
    actor: false,
    targetType: false,
  });
  const [search, setSearch] = useState('');

  const change = (next: AuditFilterState) => {
    onChange(normalizeAuditFilters(next));
  };

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const frame = requestAnimationFrame(() => closeButtonRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      anchorRef.current?.focus();
    }
  }, [open, anchorRef]);

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => element.tabIndex >= 0 && element.offsetParent !== null);
    if (!items.length) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const activeElement = document.activeElement;
    if (event.shiftKey) {
      if (activeElement === first || !panel.contains(activeElement)) {
        event.preventDefault();
        last.focus();
      }
    } else if (activeElement === last || !panel.contains(activeElement)) {
      event.preventDefault();
      first.focus();
    }
  };

  useLayoutEffect(() => {
    if (!open || window.innerWidth <= 720) {
      setPos(undefined);
      return;
    }
    let frame = 0;
    const place = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 12;
      const gap = 8;
      const width = Math.min(420, window.innerWidth - margin * 2);
      const right = Math.max(margin, Math.min(window.innerWidth - rect.right, window.innerWidth - width - margin));
      const above = Math.max(0, rect.top - gap - margin);
      const below = Math.max(0, window.innerHeight - rect.bottom - gap - margin);
      const viewportHeight = Math.max(120, window.innerHeight - margin * 2);
      const desired = Math.min(Math.max(panelRef.current?.scrollHeight ?? 0, 260), 640);
      if (Math.max(above, below) < 180) {
        setPos({ top: margin, right, width, maxHeight: viewportHeight });
      } else if (below < desired && above > below) {
        setPos({
          bottom: window.innerHeight - rect.top + gap,
          right,
          width,
          maxHeight: Math.max(120, Math.min(640, above, viewportHeight)),
        });
      } else {
        setPos({
          top: rect.bottom + gap,
          right,
          width,
          maxHeight: Math.max(120, Math.min(640, below, viewportHeight)),
        });
      }
    };
    place();
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, anchorRef]);

  useEffect(() => {
    if (open) setSearch('');
  }, [open]);

  if (!open) return null;

  const deviceLabels = {
    forgotten: settingsRu.auditUi.deviceForgotten,
    none: ru.adminPanel.noDevice,
    other: settingsRu.auditUi.deviceOther,
  };
  const { active: activeDevices, forgotten: forgottenDevices } = splitAuditDevices(devices);
  const knownDeviceIds = new Set([...activeDevices, ...forgottenDevices].map((device) => device.id));
  const missingDevices = filters.devices.filter(
    (value) => value !== 'none' && value !== 'forgotten' && !knownDeviceIds.has(value),
  );
  const options: Record<ListKey, Option[]> = {
    categories: Object.entries(settingsRu.auditUi.categories).map(([value, label]) => ({ value, label })),
    portfolios: portfolios.map((portfolio) => ({ value: portfolio.id, label: portfolio.name })),
    devices: [
      ...activeDevices.map((device) => ({ value: device.id, label: auditDeviceLabel(device, deviceLabels) })),
      ...missingDevices.map((value) => ({ value, label: shortId(value) })),
      { value: 'none', label: ru.adminPanel.noDevice },
      ...(forgottenDevices.length
        ? [
            { value: 'forgotten', label: ru.adminPanel.allForgottenDevices, group: ru.adminPanel.forgottenDevices },
            ...forgottenDevices.map((device) => ({
              value: device.id,
              label: auditDeviceLabel(device, deviceLabels),
              group: ru.adminPanel.forgottenDevices,
            })),
          ]
        : []),
    ],
    results: Object.entries(settingsRu.auditUi.results).map(([value, label]) => ({ value, label })),
    actors: [
      ...actors.map((actor) => ({ value: actor.value, label: actor.label })),
      ...filters.actors
        .filter((value) => !actors.some((actor) => actor.value === value))
        .map((value) => ({ value, label: shortId(value) })),
    ],
    targetTypes: [
      ...targetTypes.map((item) => ({ value: item.value, label: item.label })),
      ...filters.targetTypes
        .filter((value) => !targetTypes.some((item) => item.value === value))
        .map((value) => ({ value, label: value })),
    ],
  };

  const filterOptions = (list: Option[]) => {
    const query = search.trim().toLowerCase();
    return query ? list.filter((option) => option.label.toLowerCase().includes(query)) : list;
  };

  const toggle = (key: ListKey, value: string) => {
    const list = filters[key];
    const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
    change({ ...filters, [key]: next });
  };

  const updateMatch = (key: MatchKey, value: AuditMatchMode) => {
    change({ ...filters, [key]: value });
  };

  return (
    <>
      <button
        type="button"
        className="journal-filter-scrim"
        aria-label={ru.close}
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        id={panelId}
        ref={panelRef}
        className="journal-filter-panel"
        data-testid="journal-filters-panel"
        role="dialog"
        aria-modal="false"
        aria-label={ru.adminPanel.filters}
        tabIndex={-1}
        onKeyDown={onPanelKeyDown}
        style={
          pos
            ? {
                top: pos.top,
                bottom: pos.bottom,
                right: pos.right,
                width: pos.width,
                maxHeight: pos.maxHeight,
              }
            : undefined
        }
      >
        <div className="journal-filter-panel-head">
          <strong>{ru.adminPanel.filtersButton}</strong>
          <button
            ref={closeButtonRef}
            type="button"
            className="plain journal-filter-close"
            aria-label={ru.close}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="journal-filter-panel-body">
          <p className="journal-filter-intro">{ru.adminPanel.filtersIntro}</p>
          <label className="journal-filter-search">
            <span className="visually-hidden">{ru.adminPanel.searchOptions}</span>
            <input
              type="search"
              value={search}
              placeholder={ru.adminPanel.searchOptions}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {(Object.keys(sectionConfig) as SectionKey[]).map((key) => {
            const config = sectionConfig[key];
            const list = filters[config.list];
            const openSection = sections[key];
            const visibleOptions = filterOptions(options[config.list]);
            return (
              <section key={key} className={'journal-filter-section' + (openSection ? ' open' : '')}>
                <button
                  type="button"
                  className="journal-filter-section-head"
                  aria-expanded={openSection}
                  onClick={() => setSections({ ...sections, [key]: !openSection })}
                >
                  <strong>{config.title}</strong>
                  <span>
                    {list.length === 1
                      ? clearLabel(config, filters, options)
                      : list.length > 1
                        ? `${ru.adminPanel.selected} ${list.length}`
                        : config.all}
                  </span>
                  <span className="journal-filter-chevron" aria-hidden="true">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </span>
                </button>
                {openSection && (
                  <div className="journal-filter-section-body">
                    <CheckList
                      options={visibleOptions}
                      selected={list}
                      allLabel={config.all}
                      onToggle={(value) => toggle(config.list, value)}
                      onClear={() => change({ ...filters, [config.list]: [] })}
                    />
                    {key === 'portfolio' && list.length > 1 && config.match && (
                      <MatchToggle
                        value={filters[config.match]}
                        onChange={(value) => updateMatch(config.match!, value)}
                        label={config.matchLabel ?? ''}
                      />
                    )}
                    {search.trim() && !visibleOptions.length && (
                      <p className="journal-filter-hint">{ru.adminPanel.noOptions}</p>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        <div className="journal-filter-panel-foot">
          <span className="journal-filter-summary" aria-busy={previewBusy || undefined}>
            {ru.adminPanel.found}: {previewBusy ? '…' : (previewTotal ?? 0)}
            {previewBusy && <span className="journal-spinner journal-preview-spinner" aria-hidden="true" />}
          </span>
          <div className="journal-filter-panel-actions">
            <button
              type="button"
              className="journal-button journal-button-secondary journal-filter-reset"
              onClick={onReset}
            >
              {ru.adminPanel.reset}
            </button>
            <button
              type="button"
              className="journal-button journal-button-primary journal-filter-apply"
              aria-busy={previewBusy || undefined}
              onClick={onApply}
            >
              {ru.adminPanel.show} {previewBusy ? '…' : (previewTotal ?? 0)}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function clearLabel(
  config: (typeof sectionConfig)[SectionKey],
  filters: AuditFilterState,
  options: Record<ListKey, Option[]>,
) {
  const list = filters[config.list];
  if (list.length !== 1) return config.all;
  const value = list[0];
  const label = options[config.list].find((option) => option.value === value)?.label;
  return label ?? value;
}
