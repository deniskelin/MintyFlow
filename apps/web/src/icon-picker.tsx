import { useEffect, useRef, useState } from 'react';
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
  type LucideIcon,
} from 'lucide-react';
import { portfolioIconGroups, portfolioIconSchema, type PortfolioIconName } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';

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

type Appearance = { icon?: string | null | undefined; color?: string | null | undefined };
type Library = Readonly<Record<string, LucideIcon>>;
const recentKey = 'mintyflow.recentIcons';
const prefix = 'lucide:';
const defaultColor = '#059669';
const pageSize = 40;

function recentIcons(): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
    return Array.isArray(data)
      ? data.filter((id): id is string => portfolioIconSchema.safeParse(id).success).slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

function featured(id: string): id is PortfolioIconName {
  return Object.hasOwn(icons, id);
}

function labelFor(id: string) {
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
}: {
  item: Appearance;
  loaded?: Library | undefined;
  badge?: boolean | undefined;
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
  const color = item.color ?? defaultColor;
  const glyph = <Glyph aria-hidden="true" className="portfolio-icon" size={18} color={color} />;
  if (!badge) return glyph;
  return (
    <span className="item-badge" style={{ color, '--account-color': color } as React.CSSProperties}>
      {glyph}
    </span>
  );
}

export function useAppearance(item?: Appearance, required = false) {
  const initialIcon =
    item?.icon && portfolioIconSchema.safeParse(item.icon).success ? item.icon : required ? 'wallet' : null;
  const initialColor = item?.color ?? defaultColor;
  const [icon, setIcon] = useState(initialIcon);
  const [color, setColor] = useState(initialColor);
  const changed = icon !== initialIcon || (icon !== null && color !== initialColor);
  return {
    icon,
    color,
    changed,
    required,
    fields: required || changed ? { icon, color: icon ? color : null } : {},
    choose: (id: string | null) => setIcon(id),
    paint: (value: string) => {
      setColor(value);
      if (!icon) setIcon('wallet');
    },
    reset: () => {
      setIcon(initialIcon);
      setColor(initialColor);
    },
    remember: () => {
      if (!icon || (!required && !changed)) return;
      try {
        localStorage.setItem(
          recentKey,
          JSON.stringify([icon, ...recentIcons().filter((key) => key !== icon)].slice(0, 5)),
        );
      } catch {
        // Недоступное хранилище не мешает сохранить оформление.
      }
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

function luminance(rgb: number[]) {
  const channel = (byte: number) => {
    const value = byte / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb[0]!) + 0.7152 * channel(rgb[1]!) + 0.0722 * channel(rgb[2]!);
}

function useLowContrast(color: string) {
  const preview = useRef<HTMLSpanElement>(null);
  const [background, setBackground] = useState<number>();
  useEffect(() => {
    const container = preview.current?.closest('dialog, .modal-screen');
    if (!container) return;
    const update = () => {
      const rgb = getComputedStyle(container).backgroundColor.match(/\d+/g)?.map(Number);
      setBackground(rgb && rgb.length >= 3 ? luminance(rgb) : undefined);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'data-theme', 'data-palette'],
    });
    return () => observer.disconnect();
  }, []);
  const a = luminance([1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16)));
  const lowContrast =
    background !== undefined && (Math.max(a, background) + 0.05) / (Math.min(a, background) + 0.05) < 3;
  return { preview, lowContrast };
}

function PickerBody({ value, label }: PickerProps) {
  const { icon, color, choose, paint, required } = value;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [recent] = useState(recentIcons);
  const { preview, lowContrast } = useLowContrast(color);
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
  function option(key: string, previous = false) {
    const title = labelFor(key);
    return (
      <button
        type="button"
        className="plain"
        key={key}
        aria-label={previous ? accountsRu.recentIcons + ' · ' + title : title}
        title={title}
        aria-pressed={icon === key}
        onClick={() => choose(key)}
      >
        <ItemIcon loaded={library} item={{ color: icon === key ? color : 'currentColor', icon: key }} />
      </button>
    );
  }
  return (
    <>
      <div className="color">
        <label className="color">
          {accountsRu.color}
          <input
            type="color"
            name={required ? 'color' : undefined}
            value={color}
            onChange={(event) => paint(event.target.value)}
          />
        </label>
        <span ref={preview} aria-live="polite">
          {icon && (
            <>
              <ItemIcon item={value} /> {labelFor(icon)}
            </>
          )}
        </span>
      </div>
      <div className="icon-swatches" role="group" aria-label={accountsRu.color}>
        {Object.entries(accountsRu.iconColors).map(([hex, title]) => (
          <button
            type="button"
            className="plain"
            key={hex}
            title={title}
            aria-label={title}
            aria-pressed={color === hex}
            onClick={() => paint(hex)}
          >
            <span style={{ backgroundColor: hex }} />
          </button>
        ))}
      </div>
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
          {!category && !search && recent.length > 0 && (
            <div className="recent-icons">
              <strong>{accountsRu.recentIcons}</strong>
              {recent.map((key) => option(key, true))}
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
          <button type="button" className="plain" onClick={() => choose(null)}>
            {accountsRu.clearIcon}
          </button>
        )}
      </div>
    </>
  );
}
