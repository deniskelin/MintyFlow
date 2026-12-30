import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Wallet,
  Coins,
  PiggyBank,
  Landmark,
  CreditCard,
  Banknote,
  Vault,
  Receipt,
  HandCoins,
  Calculator,
  Briefcase,
  ChartNoAxesCombined,
  TrendingUp,
  ChartPie,
  Building2,
  Store,
  Laptop,
  Handshake,
  Factory,
  Presentation,
  House,
  Users,
  Baby,
  PawPrint,
  KeyRound,
  Sofa,
  Hammer,
  WashingMachine,
  Lamp,
  Droplets,
  Car,
  Bus,
  TrainFront,
  Bike,
  Truck,
  Fuel,
  Ship,
  TramFront,
  CarTaxiFront,
  Wrench,
  Plane,
  Luggage,
  Hotel,
  Map,
  Compass,
  Tent,
  Mountain,
  TreePalm,
  Camera,
  Tickets,
  ShoppingCart,
  ShoppingBag,
  Shirt,
  Gem,
  Gift,
  Utensils,
  Coffee,
  Pizza,
  Apple,
  Cake,
  Heart,
  HeartPulse,
  Pill,
  Stethoscope,
  Hospital,
  Dumbbell,
  Footprints,
  Volleyball,
  Activity,
  ShieldPlus,
  GraduationCap,
  BookOpen,
  School,
  Pencil,
  Languages,
  Lightbulb,
  Smartphone,
  Monitor,
  Wifi,
  Code,
  Gamepad2,
  Music,
  Clapperboard,
  Palette,
  Guitar,
  Theater,
  Headphones,
  PartyPopper,
  Tv,
  Puzzle,
  Target,
  Star,
  Trophy,
  Rocket,
  Flag,
  Crown,
  Sun,
  Moon,
  Sprout,
  Umbrella,
  ChevronsUpDown,
  type LucideIcon,
} from 'lucide-react';
import {
  iconPalette,
  iconPalettes,
  portfolioIconGroups,
  portfolioIconSchema,
  sameColorReference,
  type PortfolioIconName,
} from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';
import {
  clearRecentIcons,
  readRecentIcons,
  remember as rememberIcon,
  type RecentIconsReadResult,
} from './recent-icons';
import {
  panelCommit,
  panelEdit,
  panelFields,
  panelFromHex,
  panelHasErrors,
  panelSetHue,
  panelSetSaturationLightness,
  panelStep,
  panelStepRanges,
  type NumericPanelKey,
  type PanelError,
  type PanelKey,
  type PanelState,
} from './color-panel';
import { isHexColor, isLowContrast, rgbToHex, type Rgb } from './color-utils';
import {
  actualIconRgb,
  classifyColorReference,
  DEFAULT_ICON_COLOR,
  elementBackgroundRgb,
  resolveIconColor,
} from './icon-colors';

const icons = {
  wallet: Wallet,
  coins: Coins,
  piggyBank: PiggyBank,
  landmark: Landmark,
  creditCard: CreditCard,
  banknote: Banknote,
  vault: Vault,
  receipt: Receipt,
  handCoins: HandCoins,
  calculator: Calculator,
  briefcase: Briefcase,
  chart: ChartNoAxesCombined,
  trendingUp: TrendingUp,
  chartPie: ChartPie,
  building2: Building2,
  store: Store,
  laptop: Laptop,
  handshake: Handshake,
  factory: Factory,
  presentation: Presentation,
  home: House,
  users: Users,
  baby: Baby,
  pawPrint: PawPrint,
  keyRound: KeyRound,
  sofa: Sofa,
  hammer: Hammer,
  washingMachine: WashingMachine,
  lamp: Lamp,
  droplets: Droplets,
  car: Car,
  bus: Bus,
  trainFront: TrainFront,
  bike: Bike,
  truck: Truck,
  fuel: Fuel,
  ship: Ship,
  tramFront: TramFront,
  carTaxiFront: CarTaxiFront,
  wrench: Wrench,
  plane: Plane,
  luggage: Luggage,
  hotel: Hotel,
  map: Map,
  compass: Compass,
  tent: Tent,
  mountain: Mountain,
  treePalm: TreePalm,
  camera: Camera,
  tickets: Tickets,
  shoppingCart: ShoppingCart,
  shoppingBag: ShoppingBag,
  shirt: Shirt,
  gem: Gem,
  gift: Gift,
  utensils: Utensils,
  coffee: Coffee,
  pizza: Pizza,
  apple: Apple,
  cake: Cake,
  heart: Heart,
  heartPulse: HeartPulse,
  pill: Pill,
  stethoscope: Stethoscope,
  hospital: Hospital,
  dumbbell: Dumbbell,
  footprints: Footprints,
  volleyball: Volleyball,
  activity: Activity,
  shieldPlus: ShieldPlus,
  graduationCap: GraduationCap,
  bookOpen: BookOpen,
  school: School,
  pencil: Pencil,
  languages: Languages,
  lightbulb: Lightbulb,
  smartphone: Smartphone,
  monitor: Monitor,
  wifi: Wifi,
  code: Code,
  gamepad2: Gamepad2,
  music: Music,
  clapperboard: Clapperboard,
  palette: Palette,
  guitar: Guitar,
  theater: Theater,
  headphones: Headphones,
  partyPopper: PartyPopper,
  tv: Tv,
  puzzle: Puzzle,
  target: Target,
  star: Star,
  trophy: Trophy,
  rocket: Rocket,
  flag: Flag,
  crown: Crown,
  sun: Sun,
  moon: Moon,
  sprout: Sprout,
  umbrella: Umbrella,
} satisfies Record<PortfolioIconName, LucideIcon>;

type Appearance = {
  icon?: string | null | undefined;
  color?: string | null | undefined;
  base?: string | null | undefined;
};
type Library = Readonly<Record<string, LucideIcon>>;
const prefix = 'lucide:';
const pageSize = 40;

const accountFallbackColors: Readonly<Record<string, string>> = {
  DEBIT: '#0284c7',
  CASH: '#059669',
  SAVINGS: '#059669',
  DEPOSIT: '#4f46e5',
  CREDIT: '#d97706',
  LOAN: '#dc2626',
  RECEIVABLE: '#0284c7',
  BROKERAGE: '#4f46e5',
  OTHER: '#475569',
};

export type AppearanceKind = 'portfolio' | 'account' | 'category';
export type AppearanceConfig = {
  item?: Appearance | undefined;
  required?: boolean | undefined;
  kind?: AppearanceKind | undefined;
};
export type AppearanceSnapshot = { icon: string | null; storedColor: string | null; removed: boolean };
export type AppearanceInitial = {
  item: Appearance | undefined;
  required: boolean;
  kind: AppearanceKind;
  isNew: boolean;
  snapshot: AppearanceSnapshot;
  initialIcon: string | null;
  initialStoredColor: string | null;
};
export type AppearanceFields = { icon?: string | null; color?: string | null };
export type AppearanceView = {
  icon: string | null;
  color: string;
  storedColor: string | null;
  initialStoredColor: string | null;
  changed: boolean;
  required: boolean;
  fields: AppearanceFields;
};

function legacyFallbackColor(item: Appearance | undefined, kind: AppearanceKind) {
  if (kind === 'account') {
    return accountFallbackColors[item?.base ?? ''] ?? accountFallbackColors.OTHER!;
  }
  return DEFAULT_ICON_COLOR;
}

export function appearanceInitialState(config: AppearanceConfig): AppearanceInitial {
  const required = config.required ?? false;
  const kind = config.kind ?? (required ? 'portfolio' : 'account');
  const item = config.item;
  const isNew = item == null;
  const validIcon = item?.icon && portfolioIconSchema.safeParse(item.icon).success ? item.icon : null;
  const initialIcon = validIcon ?? (kind === 'portfolio' ? 'wallet' : null);
  const initialStoredColor = isNew ? 'theme' : (item.color ?? null);
  return {
    item,
    required,
    kind,
    isNew,
    snapshot: { icon: initialIcon, storedColor: initialStoredColor, removed: false },
    initialIcon,
    initialStoredColor,
  };
}

export function appearanceState(initial: AppearanceInitial, snapshot: AppearanceSnapshot): AppearanceView {
  const reference = snapshot.storedColor ?? legacyFallbackColor(initial.item, initial.kind);
  const color = isHexColor(reference) ? reference.toLowerCase() : reference;
  const changed =
    snapshot.icon !== initial.initialIcon || !sameColorReference(snapshot.storedColor, initial.initialStoredColor);
  let fields: AppearanceFields = {};
  if (initial.isNew) {
    if (initial.kind === 'portfolio') {
      fields = { icon: snapshot.icon, color: snapshot.storedColor ?? 'theme' };
    } else if (initial.kind === 'account') {
      const storedColor = snapshot.storedColor ?? 'theme';
      fields = snapshot.icon ? { icon: snapshot.icon, color: storedColor } : { color: storedColor };
    } else if (snapshot.icon !== null) {
      fields = { icon: snapshot.icon, color: snapshot.storedColor ?? 'theme' };
    }
  } else if (snapshot.removed) {
    fields = { icon: null, color: null };
  } else {
    if (snapshot.icon !== initial.initialIcon || initial.required) fields.icon = snapshot.icon;
    if (!sameColorReference(snapshot.storedColor, initial.initialStoredColor)) {
      fields.color = snapshot.storedColor;
    }
  }
  return {
    icon: snapshot.icon,
    color,
    storedColor: snapshot.storedColor,
    initialStoredColor: initial.initialStoredColor,
    changed,
    required: initial.required,
    fields,
  };
}

export function appearanceChoose(
  initial: AppearanceInitial,
  snapshot: AppearanceSnapshot,
  id: string | null,
): AppearanceSnapshot {
  if (id === null) {
    if (initial.isNew) {
      return {
        icon: null,
        storedColor: initial.kind === 'category' ? initial.initialStoredColor : snapshot.storedColor,
        removed: false,
      };
    }
    return { ...snapshot, icon: null, removed: true };
  }
  return { icon: id, storedColor: snapshot.storedColor, removed: false };
}

export function appearancePaint(snapshot: AppearanceSnapshot, reference: string): AppearanceSnapshot {
  const storedColor = isHexColor(reference) ? reference.toLowerCase() : reference;
  return {
    icon: snapshot.icon ?? 'wallet',
    storedColor,
    removed: false,
  };
}

function featured(id: string): id is PortfolioIconName {
  return Object.hasOwn(icons, id);
}

export function iconLabel(id: string) {
  return featured(id)
    ? accountsRu.portfolioIcons[id].label
    : id.startsWith(prefix)
      ? id.slice(prefix.length).replace(/([a-z])([A-Z])/g, '$1 $2')
      : accountsRu.portfolioIcons.wallet.label;
}

function useLibrary(enabled: boolean) {
  const [library, setLibrary] = useState<Library>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || library || failed) return;
    let active = true;
    void import('./lucide-library').then(
      (module) => {
        if (active) setLibrary(module.library);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, library, failed]);
  return { library, failed, retry: () => setFailed(false) };
}

export function ItemIcon({
  item,
  loaded,
  badge,
  color: colorOverride,
}: {
  item: Appearance;
  loaded?: Library | undefined;
  badge?: boolean | undefined;
  color?: string | undefined;
}) {
  const id = item.icon ?? 'wallet';
  const { library: dynamic } = useLibrary(!loaded && id.startsWith(prefix));
  const library = loaded ?? dynamic;
  const name = id.slice(prefix.length);
  const Glyph = featured(id)
    ? icons[id]
    : library && id.startsWith(prefix) && Object.hasOwn(library, name)
      ? library[name]!
      : Wallet;
  const color = colorOverride !== undefined ? colorOverride : resolveIconColor(item.color);
  const glyph = <Glyph aria-hidden="true" className="portfolio-icon" size={18} color={color} />;
  if (!badge) return glyph;
  return (
    <span className="item-badge" style={{ color, '--account-color': color } as CSSProperties}>
      {glyph}
    </span>
  );
}

export function useAppearance(item?: Appearance, required = false, kind?: AppearanceKind) {
  const [initial] = useState(() => appearanceInitialState({ item, required, kind }));
  const [snapshot, setSnapshot] = useState(initial.snapshot);
  const view = appearanceState(initial, snapshot);
  return {
    ...view,
    choose: (id: string | null) => setSnapshot((previous) => appearanceChoose(initial, previous, id)),
    paint: (reference: string) => setSnapshot((previous) => appearancePaint(previous, reference)),
    reset: () => setSnapshot(initial.snapshot),
    remember: () => {
      const current = appearanceState(initial, snapshot);
      if (!current.icon || (!required && !current.changed)) return;
      rememberIcon(current.icon);
    },
  };
}

function normalize(value: string) {
  return value.toLowerCase().replaceAll('ё', 'е').trim();
}

const groups = (Object.keys(portfolioIconGroups) as (keyof typeof portfolioIconGroups)[]).map((id) => ({
  id,
  label: accountsRu.iconGroups[id],
  entries: portfolioIconGroups[id].map((key) => {
    const { label, keywords } = accountsRu.portfolioIcons[key];
    return { key, search: normalize([label, keywords, key, accountsRu.iconGroups[id]].join(' ')) };
  }),
}));

const paletteNameMap: Readonly<Record<string, string>> = accountsRu.iconPaletteNames;
const colorNameMap: Readonly<Record<string, Readonly<Record<string, string>>>> = accountsRu.iconColorNames;

function paletteDisplayName(id: string) {
  return paletteNameMap[id] ?? id;
}

function colorDisplayName(paletteId: string, colorId: string) {
  return colorNameMap[paletteId]?.[colorId] ?? accountsRu.iconColorUnknown;
}

function colorLabel(reference: string) {
  const info = classifyColorReference(reference);
  if (info.type === 'theme') return accountsRu.iconColorTheme;
  if (info.type === 'palette') {
    return info.known ? colorDisplayName(info.paletteId, info.colorId) : accountsRu.iconColorUnknown;
  }
  if (info.type === 'custom') return accountsRu.iconColorCustomValue.replace('{color}', info.hex);
  return accountsRu.iconColorUnknown;
}

function panelErrorText(error: PanelError | undefined) {
  if (error === 'hex') return accountsRu.invalidHex;
  if (error === 'range') return accountsRu.outOfRange;
  if (error === 'number') return accountsRu.invalidNumber;
  return '';
}

function useLowContrast(color: string) {
  const preview = useRef<HTMLSpanElement>(null);
  const [background, setBackground] = useState<Rgb | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const update = () => {
      setBackground(elementBackgroundRgb(preview.current));
      setRevision((value) => value + 1);
    };
    update();
    let observer: MutationObserver | undefined;
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      observer = new MutationObserver(update);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'data-theme', 'data-palette'],
      });
    }
    const media =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : undefined;
    media?.addEventListener('change', update);
    return () => {
      observer?.disconnect();
      media?.removeEventListener('change', update);
    };
  }, []);
  const foreground = useMemo(() => actualIconRgb(color), [color, revision]);
  const lowContrast = background !== null && isLowContrast(foreground, background);
  return { preview, lowContrast };
}

type PickerProps = { value: ReturnType<typeof useAppearance>; label: string };
export function IconPicker({ value, label }: PickerProps) {
  const [open, setOpen] = useState(value.required);
  if (value.required) return <PickerBody value={value} label={label} />;
  return (
    <div className="optional-icon">
      <button
        className="plain"
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {value.icon && <ItemIcon item={value} />} {label} {open ? '−' : '+'}
      </button>
      {open && <PickerBody value={value} label={label} />}
    </div>
  );
}

type ColorPanelProps = {
  panel: PanelState;
  panelId: string;
  headingId: string;
  onChange: (updater: (previous: PanelState) => PanelState) => void;
  onCancel: () => void;
  onSave: (hex: string) => void;
};

export function ColorPanel({ panel, panelId, headingId, onChange, onCancel, onSave }: ColorPanelProps) {
  const [copyStatus, setCopyStatus] = useState<'' | 'copied' | 'failed'>('');
  const [scrubbing, setScrubbing] = useState<NumericPanelKey | null>(null);
  const inputs = useRef<Partial<Record<PanelKey, HTMLInputElement | null>>>({});
  const area = useRef<HTMLDivElement>(null);
  const scrub = useRef<{
    pointerId: number;
    key: NumericPanelKey;
    lastY: number;
    startValue: number;
    accumulated: number;
    applied: number;
    moved: number;
  } | null>(null);

  useEffect(() => {
    inputs.current.h?.focus();
  }, []);

  function pointerUpdate(event: ReactPointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    onChange((previous) => panelSetSaturationLightness(previous, Math.round(x * 100), Math.round((1 - y) * 100)));
  }

  async function copyHex() {
    const value = panel.draft.hex;
    setCopyStatus('');
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        setCopyStatus('copied');
        return;
      }
    } catch {
      // Переходим к доступному запасному способу копирования.
    }
    const input = inputs.current.hex;
    if (input) {
      input.focus();
      input.select();
      try {
        if (typeof document !== 'undefined' && document.execCommand('copy')) {
          setCopyStatus('copied');
          return;
        }
      } catch {
        // Ошибка копирования не должна ломать панель.
      }
    }
    setCopyStatus('failed');
  }

  function inputHandlers(key: PanelKey) {
    return {
      value: panel.fields[key],
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        onChange((previous) => panelEdit(previous, key, event.target.value)),
      onBlur: () => onChange((previous) => panelCommit(previous, key)),
      onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          onChange((previous) => panelCommit(previous, key));
          return;
        }
        if (key === 'hex') return;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          const direction = event.key === 'ArrowUp' ? 1 : -1;
          onChange((previous) => panelStep(previous, key, direction * (event.shiftKey ? 10 : 1)));
          return;
        }
        if (event.key === 'PageUp' || event.key === 'PageDown') {
          event.preventDefault();
          onChange((previous) => panelStep(previous, key, event.key === 'PageUp' ? 10 : -10));
          return;
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const range = panelStepRanges[key];
          const target = event.key === 'Home' ? range.min : range.max;
          onChange((previous) => panelStep(previous, key, target - Number(panelFields(previous.draft)[key])));
        }
      },
      'aria-invalid': panel.errors[key] ? true : undefined,
      'aria-describedby': panel.errors[key] ? `${panelId}-${key}-error` : undefined,
      autoComplete: 'off',
      spellCheck: false,
    };
  }

  function fieldError(key: PanelKey) {
    const error = panel.errors[key];
    return error ? (
      <small id={`${panelId}-${key}-error`} className="icon-color-error">
        {panelErrorText(error)}
      </small>
    ) : null;
  }

  function startScrub(key: NumericPanelKey, event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || scrub.current) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Захват указателя может быть недоступен в среде без браузера.
    }
    scrub.current = {
      pointerId: event.pointerId,
      key,
      lastY: event.clientY,
      startValue: Number(panelFields(panel.draft)[key]),
      accumulated: 0,
      applied: 0,
      moved: 0,
    };
    setScrubbing(key);
  }

  function moveScrub(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = scrub.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const range = panelStepRanges[drag.key];
    const deltaY = drag.lastY - event.clientY;
    drag.lastY = event.clientY;
    drag.moved += Math.abs(deltaY);
    const unitsPerPixel = (range.max - range.min) / 180;
    const modifier = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
    drag.accumulated += deltaY * unitsPerPixel * modifier;
    drag.accumulated = Math.min(
      range.max - drag.startValue,
      Math.max(range.min - drag.startValue, drag.accumulated),
    );
    const steps = Math.round(drag.accumulated);
    if (steps === drag.applied) return;
    drag.applied = steps;
    const next = drag.startValue + steps;
    onChange((previous) => panelEdit(previous, drag.key, String(next)));
  }

  function finishScrub(event: ReactPointerEvent<HTMLButtonElement>, focusOnTap: boolean) {
    const drag = scrub.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    scrub.current = null;
    setScrubbing(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Указатель уже отпущен.
      }
    }
    if (focusOnTap && drag.moved < 3) {
      const input = inputs.current[drag.key];
      input?.focus();
      input?.select();
    }
  }

  function numericField(key: NumericPanelKey, symbol: string, accessibleName: string) {
    const inputId = `${panelId}-${key}`;
    return (
      <div className="icon-color-field" key={key}>
        <label htmlFor={inputId}>{symbol}</label>
        <div className="icon-color-input-row">
          <input
            {...inputHandlers(key)}
            id={inputId}
            ref={(node) => {
              inputs.current[key] = node;
            }}
            aria-label={accessibleName}
            inputMode="numeric"
          />
          <button
            type="button"
            className="icon-color-scrub"
            tabIndex={-1}
            aria-label={accountsRu.scrubField.replace('{symbol}', symbol)}
            title={accountsRu.scrubHint}
            data-scrubbing={scrubbing === key ? '' : undefined}
            onPointerDown={(event) => startScrub(key, event)}
            onPointerMove={moveScrub}
            onPointerUp={(event) => finishScrub(event, true)}
            onPointerCancel={(event) => finishScrub(event, false)}
            onLostPointerCapture={(event) => finishScrub(event, false)}
          >
            <ChevronsUpDown aria-hidden="true" size={16} />
          </button>
        </div>
        {fieldError(key)}
      </div>
    );
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }

  const displayed = panelFields(panel.draft);
  const saturation = Number(displayed.s);
  const lightness = Number(displayed.l);
  const hue = Number(displayed.h);

  return (
    <section id={panelId} className="icon-color-panel" aria-labelledby={headingId} onKeyDown={handleKeyDown}>
      <h3 id={headingId}>{accountsRu.iconColorCustom}</h3>
      <div
        ref={area}
        className="icon-color-area"
        aria-hidden="true"
        style={{
          background: `linear-gradient(to bottom, #fff 0%, transparent 50%, #000 100%), linear-gradient(to right, #808080 0%, transparent 100%), hsl(${hue} 100% 50%)`,
        }}
        onPointerDown={(event) => {
          event.preventDefault();
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Захват указателя может быть недоступен в среде без браузера.
          }
          pointerUpdate(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons > 0 || event.currentTarget.hasPointerCapture?.(event.pointerId)) pointerUpdate(event);
        }}
      >
        <span
          className="icon-color-area-marker"
          style={{
            left: `${saturation}%`,
            top: `${100 - lightness}%`,
            backgroundColor: panel.draft.hex,
          }}
        />
      </div>
      <input
        type="range"
        className="icon-color-hue"
        min={0}
        max={359}
        step={1}
        value={hue}
        aria-label={accountsRu.hueSlider}
        style={{ '--icon-color-hue': `hsl(${hue} 100% 50%)` } as CSSProperties}
        onChange={(event) => onChange((previous) => panelSetHue(previous, Number(event.target.value)))}
      />
      <div className="icon-color-preview-swatch" style={{ backgroundColor: panel.draft.hex }} aria-hidden="true" />
      <div className="icon-color-channels icon-color-hsl">
        {numericField('h', 'H', accountsRu.hueField)}
        {numericField('s', 'S', accountsRu.saturationField)}
        {numericField('l', 'L', accountsRu.lightnessField)}
      </div>
      <div className="icon-color-channels icon-color-rgb">
        {numericField('r', 'R', accountsRu.redField)}
        {numericField('g', 'G', accountsRu.greenField)}
        {numericField('b', 'B', accountsRu.blueField)}
      </div>
      <label className="icon-color-field icon-color-hex-field">
        <span>#</span>
        <input
          {...inputHandlers('hex')}
          ref={(node) => {
            inputs.current.hex = node;
          }}
          aria-label={accountsRu.hexField}
        />
        {fieldError('hex')}
      </label>
      <div className="icon-color-actions">
        <button type="button" className="plain icon-color-copy" onClick={() => void copyHex()}>
          {accountsRu.copyHex}
        </button>
        <span className="icon-color-copy-status" role="status" aria-live="polite">
          {copyStatus === 'copied' ? accountsRu.copiedHex : copyStatus === 'failed' ? accountsRu.copyHexFailed : ''}
        </span>
        <span className="icon-color-actions-spacer" />
        <button type="button" className="secondary" onClick={onCancel}>
          {accountsRu.colorCancel}
        </button>
        <button type="button" disabled={panelHasErrors(panel)} onClick={() => onSave(panel.draft.hex)}>
          {accountsRu.colorSave}
        </button>
      </div>
    </section>
  );
}

function PickerBody({ value, label }: PickerProps) {
  const { icon, required } = value;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [recent, setRecent] = useState<RecentIconsReadResult>(() => readRecentIcons());
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [paletteId, setPaletteId] = useState(() => {
    const info = classifyColorReference(value.color);
    return info.type === 'palette' && info.known ? info.paletteId : (iconPalettes[0]?.id ?? 'popular');
  });
  const palette = iconPalette(paletteId) ?? iconPalettes[0]!;
  const customRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const headingId = useId();
  const selected = classifyColorReference(value.color);
  const selectedPaletteReference = selected.type === 'palette' && selected.known ? selected.reference : null;
  const previewReference = panel ? panel.draft.hex : value.color;
  const { preview, lowContrast } = useLowContrast(previewReference);
  const previewLabel = colorLabel(previewReference);

  function closePanel(refocus: boolean) {
    setPanel(null);
    if (refocus) customRef.current?.focus();
  }

  function toggleCustom() {
    if (panel) {
      closePanel(true);
      return;
    }
    const rgb = actualIconRgb(value.color);
    setPanel(panelFromHex(rgbToHex(rgb)));
  }

  function pickColor(reference: string, event: ReactMouseEvent<HTMLButtonElement>) {
    if (panel) setPanel(null);
    value.paint(reference);
    event.currentTarget.focus();
  }

  const search = normalize(query);
  const terms = search.split(/\s+/);
  const full = category === 'lucide';
  const includeLibrary = full || (!category && /^[a-z0-9 -]+$/.test(search));
  const { library, failed, retry } = useLibrary(includeLibrary);
  const matches = groups
    .filter((group) => !category || group.id === category)
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => terms.every((term) => entry.search.includes(term))),
    }))
    .filter((group) => group.entries.length);
  const extra =
    includeLibrary && library
      ? Object.keys(library).filter((key) =>
          terms.every((term) => key.toLowerCase().includes(term.replaceAll('-', ''))),
        )
      : [];
  const empty = !matches.length && !extra.length && (!includeLibrary || !!library);
  const recentIcons = recent.status === 'valid' ? recent.icons : [];
  const recentIssue =
    recent.status === 'corrupted'
      ? { message: accountsRu.recentIconsCorrupted, action: 'clear' as const }
      : recent.status === 'error'
        ? { message: accountsRu.recentIconsError, action: 'retry' as const }
        : null;
  const showRecent = !category && !search && (recentIcons.length > 0 || recentIssue !== null);
  function retryRecent() {
    setRecent(readRecentIcons());
  }
  function clearRecent() {
    const result = clearRecentIcons();
    setRecent(result.ok ? { status: 'empty', icons: [] } : { status: 'error' });
  }

  function option(key: string, previous = false) {
    const title = iconLabel(key);
    const selectedIconColor = resolveIconColor(previewReference);
    return (
      <button
        type="button"
        className="plain"
        key={key}
        aria-label={previous ? accountsRu.recentIcons + ' · ' + title : title}
        title={title}
        aria-pressed={icon === key}
        onClick={() => value.choose(key)}
      >
        <ItemIcon loaded={library} item={{ icon: key }} color={icon === key ? selectedIconColor : 'currentColor'} />
      </button>
    );
  }

  return (
    <>
      <div className="color icon-color-preview-row">
        <span ref={preview} className="icon-color-preview" aria-live="polite">
          {icon && (
            <>
              <ItemIcon item={{ icon, color: previewReference }} /> {iconLabel(icon)}
            </>
          )}
        </span>
        <span className="icon-color-current">{previewLabel}</span>
      </div>
      <label className="icon-palette-control">
        <span>{accountsRu.iconColorPalette}</span>
        <select
          aria-label={accountsRu.iconColorPalette}
          value={paletteId}
          onChange={(event) => {
            const next = event.target.value;
            if (next !== paletteId) setPaletteId(next);
          }}
        >
          {iconPalettes.map((item) => (
            <option key={item.id} value={item.id}>
              {paletteDisplayName(item.id)}
            </option>
          ))}
        </select>
      </label>
      <div className="icon-swatches" role="group" aria-label={accountsRu.iconColorSwatches}>
        <button
          type="button"
          className="plain icon-color-swatch icon-color-theme"
          title={accountsRu.iconColorTheme}
          aria-label={accountsRu.iconColorTheme}
          aria-pressed={selected.type === 'theme'}
          onClick={(event) => pickColor('theme', event)}
        >
          <span style={{ backgroundColor: resolveIconColor('theme') }} />
        </button>
        {palette.colors.map((color) => {
          const reference = `palette:${palette.id}:${color.id}`;
          const name = colorDisplayName(palette.id, color.id);
          return (
            <button
              type="button"
              className="plain icon-color-swatch"
              key={reference}
              title={name}
              aria-label={name}
              aria-pressed={selectedPaletteReference === reference}
              onClick={(event) => pickColor(reference, event)}
            >
              <span style={{ backgroundColor: resolveIconColor(reference) }} />
            </button>
          );
        })}
        <button
          ref={customRef}
          type="button"
          className="plain icon-color-swatch icon-color-custom"
          title={accountsRu.iconColorCustom}
          aria-label={accountsRu.iconColorCustom}
          aria-pressed={selected.type === 'custom'}
          aria-expanded={panel !== null}
          aria-controls={panelId}
          onClick={toggleCustom}
        >
          <span className="icon-color-custom-circle" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        </button>
      </div>
      {panel && (
        <ColorPanel
          panel={panel}
          panelId={panelId}
          headingId={headingId}
          onChange={(updater) => setPanel((previous) => (previous ? updater(previous) : previous))}
          onCancel={() => closePanel(true)}
          onSave={(hex) => {
            value.paint(hex);
            closePanel(true);
          }}
        />
      )}
      {icon && lowContrast && <small role="status">{accountsRu.lowIconContrast}</small>}
      <div role="group" aria-label={label} className="portfolio-picker">
        <strong>{label}</strong>
        <input
          type="search"
          aria-label={accountsRu.iconSearch}
          placeholder={accountsRu.iconSearch}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(pageSize);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
        <select
          aria-label={accountsRu.iconCategory}
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setLimit(pageSize);
          }}
        >
          <option value="">{accountsRu.allIconCategories}</option>
          <option value="lucide">{accountsRu.fullLibrary}</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.label}
            </option>
          ))}
        </select>
        {full && <small>{accountsRu.libraryHint}</small>}
        <div className="portfolio-results" key={JSON.stringify([category, query])}>
          {showRecent && (
            <div className="recent-icons" role="group" aria-label={accountsRu.recentIcons}>
              <strong>{accountsRu.recentIcons}</strong>
              {recentIssue ? (
                <div
                  role="alert"
                  style={{
                    gridColumn: '1 / -1',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '6px 8px',
                  }}
                >
                  <span>{recentIssue.message}</span>
                  <button
                    type="button"
                    className="plain"
                    style={{ width: 'auto', minHeight: 32, padding: '4px 8px' }}
                    onClick={recentIssue.action === 'clear' ? clearRecent : retryRecent}
                  >
                    {recentIssue.action === 'clear' ? accountsRu.clearRecentIcons : accountsRu.retryRecentIcons}
                  </button>
                </div>
              ) : (
                recentIcons.map((key) => option(key, true))
              )}
            </div>
          )}
          {empty && (
            <div role="status">
              {accountsRu.noIcons}
              <button
                type="button"
                className="plain"
                onClick={() => {
                  setCategory('');
                  setQuery('');
                }}
              >
                {accountsRu.resetIconSearch}
              </button>
            </div>
          )}
          {matches.map((group) => (
            <div key={group.id} role="group" aria-label={group.label} className="portfolio-icons">
              {!category && <strong>{group.label}</strong>}
              {group.entries.map(({ key }) => option(key))}
            </div>
          ))}
          {includeLibrary && !library && (
            <div role="status">
              {failed ? (
                <>
                  {accountsRu.libraryError}
                  <button type="button" className="plain" onClick={retry}>
                    {accountsRu.retryIcons}
                  </button>
                </>
              ) : (
                accountsRu.libraryLoading
              )}
            </div>
          )}
          {extra.length > 0 && (
            <div className="portfolio-icons">
              <strong>
                {accountsRu.fullLibrary} · {extra.length}
              </strong>
              {extra.slice(0, limit).map((key) => option(prefix + key))}
              {extra.length > limit && (
                <button className="plain more-icons" type="button" onClick={() => setLimit(limit + pageSize)}>
                  {accountsRu.moreIcons}
                </button>
              )}
            </div>
          )}
        </div>
        {!required && icon && (
          <button type="button" className="plain" onClick={() => value.choose(null)}>
            {accountsRu.clearIcon}
          </button>
        )}
      </div>
    </>
  );
}
