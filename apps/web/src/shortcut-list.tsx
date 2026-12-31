import { useId, useRef, useState, type PointerEvent } from 'react';
import { useHomeContext } from './home-context';
import {
  Icon,
  capabilityGroups,
  capabilityLabels,
  defaultDesktopBlocks,
  defaultOrder,
  desktopBlockLabels,
  desktopBlockOrder,
  desktopBlocks,
  desktopShortcutConfig,
  settingsIcon,
  shortcutIcon,
  shortcutOrder,
  type Shortcut,
  type CapabilityLink,
} from './navigation';
import { navRu } from './navigation.ru';
import { ru } from './ru';

import './shortcut-list.css';

const copy = ru.capabilities;
function label(key: Shortcut) {
  return key === 'create' ? copy.create : capabilityLabels[key];
}
function reorder(order: Shortcut[], from: number, to: number) {
  const next = [...order];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
function shiftedVisible(from: number, to: number, visible: number) {
  if (from < visible && to >= visible) return visible - 1;
  if (from >= visible && to < visible) return visible + 1;
  return visible;
}

export function ShortcutList({
  scope,
  showSettings,
  open,
  create,
  settings,
  available,
}: {
  scope: 'desktop' | 'mobile';
  showSettings: boolean;
  open: (key: CapabilityLink) => void;
  create: (() => void) | undefined;
  settings: boolean;
  available: (key: CapabilityLink) => boolean;
}) {
  const { preferences, patchPreferences } = useHomeContext();
  const compact = scope === 'mobile';
  const config = compact
    ? { order: shortcutOrder(preferences.mobileShortcuts), visible: 4 }
    : desktopShortcutConfig(preferences);
  const { order, visible } = config;
  const blocks = desktopBlocks(preferences);
  const [expanded, setExpanded] = useState<Shortcut>();
  const [preview, setPreview] = useState<{ order: Shortcut[]; visible: number }>();
  const [announcement, announce] = useState('');
  const [picking, setPicking] = useState(false);
  const pickerId = useId();
  const headingId = useId();
  const drag = useRef<{ id: number; from: number; to: number; y: number; centers: number[] } | undefined>(
    undefined,
  );
  const moved = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const shown = preview ?? config;
  const pickerGroups = capabilityGroups
    .map(
      ([group, items]) =>
        [group, items.filter((key): key is CapabilityLink => key !== 'create' && available(key))] as const,
    )
    .filter(([, items]) => items.length > 0);
  function add(key: CapabilityLink) {
    if (order.includes(key)) return;
    const next = [...order];
    const at = Math.min(visible, next.length);
    next.splice(at, 0, key);
    if (compact) patchPreferences({ mobileShortcuts: next });
    else patchPreferences({ desktopShortcuts: next, desktopShortcutCount: visible + 1 });
    announce(label(key) + '. ' + copy.added);
  }
  function remove(key: Shortcut) {
    if (defaultOrder.includes(key)) return;
    const index = order.indexOf(key);
    if (index === -1) return;
    const next = order.filter((item) => item !== key);
    if (compact) patchPreferences({ mobileShortcuts: next });
    else
      patchPreferences({
        desktopShortcuts: next,
        desktopShortcutCount: index < visible ? Math.max(0, visible - 1) : visible,
      });
    if (expanded === key) setExpanded(undefined);
    announce(label(key) + '. ' + copy.removed);
  }
  function apply(from: number, to: number, baseOrder: Shortcut[], baseVisible: number) {
    if (from === to || to < 0 || to >= baseOrder.length) return;
    const next = reorder(baseOrder, from, to);
    const nextVisible = compact ? baseVisible : shiftedVisible(from, to, baseVisible);
    if (compact) patchPreferences({ mobileShortcuts: next });
    else patchPreferences({ desktopShortcuts: next, desktopShortcutCount: nextVisible });
    const zone = compact
      ? to >= baseVisible
        ? ', ' + copy.overflow
        : ''
      : to < nextVisible
        ? ', ' + copy.panel
        : ', ' + copy.overflowDesktop;
    announce(label(next[to]!) + '. ' + copy.position + ' ' + (to + 1) + zone);
  }
  function start(event: PointerEvent<HTMLButtonElement>, from: number) {
    if (event.button !== 0 || drag.current || !list.current) return;
    moved.current = false;
    const centers = Array.from(list.current.querySelectorAll('.shortcut-row'), (row) => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, from, to: from, y: event.clientY, centers };
  }
  function track(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (current?.id !== event.pointerId || (Math.abs(event.clientY - current.y) < 5 && !preview)) return;
    const { centers, from } = current;
    const y = centers[from]! + event.clientY - current.y;
    const to = centers.reduce((best, c, i) => (Math.abs(y - c) < Math.abs(y - centers[best]!) ? i : best), 0);
    if (to !== current.to) {
      moved.current = true;
      current.to = to;
      setPreview({
        order: reorder(order, from, to),
        visible: compact ? visible : shiftedVisible(from, to, visible),
      });
    }
  }
  function finish(event: PointerEvent<HTMLButtonElement>, save: boolean) {
    const current = drag.current;
    if (current?.id !== event.pointerId) return;
    drag.current = undefined;
    setPreview(undefined);
    if (save) apply(current.from, current.to, order, visible);
  }
  return (
    <section className="shortcuts" data-menu-scope={scope} aria-labelledby={headingId}>
      <div className="shortcut-header">
        <h3 id={headingId}>{compact ? copy.menuMobile : copy.menuDesktop}</h3>
        <button
          type="button"
          className="plain"
          onClick={() => {
            setExpanded(undefined);
            if (compact) patchPreferences({ mobileShortcuts: [...defaultOrder] });
            else
              patchPreferences({
                desktopShortcuts: [...defaultOrder],
                desktopShortcutCount: 5,
                desktopBlocks: [...defaultDesktopBlocks],
              });
          }}
        >
          {copy.reset}
        </button>
      </div>
      <p>{compact ? copy.hint : copy.desktopHint}</p>
      <div ref={list} className="shortcut-list">
        {order.map((key, index) => {
          const pos = shown.order.indexOf(key);
          const title = label(key);
          const content = (
            <>
              <Icon path={shortcutIcon(key)} />
              {title}
            </>
          );
          return (
            <div
              key={key}
              className="shortcut-row navigation-link"
              style={{ order: pos * 2 }}
              data-border={pos > 0 && pos !== shown.visible ? 'true' : undefined}
              data-zone={pos < shown.visible ? 'panel' : 'overflow'}
              data-moving={!!preview && drag.current?.from === index}
            >
              <button
                type="button"
                className="plain"
                disabled={key === 'create' && !create}
                onClick={() => (key === 'create' ? create?.() : open(key))}
              >
                {content}
              </button>
              {expanded === key && (
                <div className="shortcut-steps">
                  {[-1, 1].map((step) => (
                    <button
                      type="button"
                      className="plain"
                      key={step}
                      disabled={!order[index + step]}
                      aria-label={copy.move + ' ' + title + ', ' + copy.position + ' ' + (index + step + 1)}
                      onClick={() => apply(index, index + step, order, visible)}
                    >
                      {step < 0 ? '↑' : '↓'}
                    </button>
                  ))}
                </div>
              )}
              {!defaultOrder.includes(key) && (
                <button
                  type="button"
                  className="plain shortcut-remove"
                  aria-label={copy.remove + ' ' + title}
                  onClick={() => remove(key)}
                >
                  <Icon path="M6 6l12 12M18 6 6 18" />
                </button>
              )}
              <button
                type="button"
                className="plain shortcut-grip"
                aria-expanded={expanded === key}
                aria-label={copy.move + ' ' + title}
                onClick={(event) => {
                  if (!event.detail || !moved.current) setExpanded(expanded === key ? undefined : key);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    apply(index, index + (event.key === 'ArrowUp' ? -1 : 1), order, visible);
                  }
                }}
                onPointerDown={(event) => start(event, index)}
                onPointerMove={track}
                onPointerUp={(event) => finish(event, true)}
                onLostPointerCapture={(event) => finish(event, false)}
              >
                <Icon path="M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1" />
              </button>
            </div>
          );
        })}
        <div className="shortcut-divider" style={{ order: shown.visible * 2 - 1 }}>
          {compact ? copy.overflow : copy.overflowDesktop}
        </div>
      </div>
      <div className="shortcut-add">
        <button
          type="button"
          className="plain"
          aria-expanded={picking}
          aria-controls={pickerId}
          onClick={() => setPicking((value) => !value)}
        >
          <Icon path={picking ? 'M5 12h14' : 'M5 12h14M12 5v14'} />
          {copy.addItem}
        </button>
        {picking && (
          <div id={pickerId} className="shortcut-picker">
            {pickerGroups.length === 0 && <p>{copy.emptyPicker}</p>}
            {pickerGroups.map(([group, items]) => (
              <section key={group} aria-label={group}>
                <h3>{group}</h3>
                <div className="shortcut-picker-list">
                  {items.map((key) => {
                    const added = order.includes(key);
                    return (
                      <button type="button" className="plain" key={key} disabled={added} onClick={() => add(key)}>
                        <Icon path={shortcutIcon(key)} />
                        <span>{capabilityLabels[key]}</span>
                        {added && <small>{copy.alreadyAdded}</small>}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      {!compact && (
        <fieldset className="shortcut-blocks">
          <legend>{copy.extraBlocks}</legend>
          <p>{copy.extraBlocksHint}</p>
          {desktopBlockOrder.map((block) => {
            const checked = blocks.includes(block);
            return (
              <label key={block} className="shortcut-block-option">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    const next = event.target.checked
                      ? desktopBlockOrder.filter((item) => item === block || blocks.includes(item))
                      : blocks.filter((item) => item !== block);
                    patchPreferences({ desktopBlocks: next });
                  }}
                />
                <span>{desktopBlockLabels[block]}</span>
              </label>
            );
          })}
        </fieldset>
      )}
      {compact && showSettings && settings && (
        <div className="navigation-link shortcut-settings">
          <button
            type="button"
            className="plain"
            aria-label={capabilityLabels.settings}
            onClick={() => open('settings')}
          >
            <Icon path={settingsIcon} />
            {navRu.settings}
          </button>
        </div>
      )}
      <span className="visually-hidden" role="status">
        {announcement}
      </span>
    </section>
  );
}
