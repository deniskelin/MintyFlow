import { useState } from 'react';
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
import { portfolioIconGroups, type Portfolio, type PortfolioIconName } from '@mintyflow/contracts';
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

export function PortfolioIcon({ item }: { item: Pick<Portfolio, 'icon' | 'color'> }) {
  const Glyph = icons[item.icon ?? 'wallet'];
  return <Glyph aria-hidden="true" className="portfolio-icon" size={18} color={item.color} />;
}

function normalize(value: string) {
  return value.toLowerCase().replaceAll('ё', 'е').trim();
}

const groups = (Object.keys(portfolioIconGroups) as (keyof typeof portfolioIconGroups)[]).map((id) => ({
  id,
  label: accountsRu.iconGroups[id],
  entries: portfolioIconGroups[id].map((key) => {
    const { label, keywords } = accountsRu.portfolioIcons[key];
    return { key, label, search: normalize([label, keywords, key, accountsRu.iconGroups[id]].join(' ')) };
  }),
}));

export function PortfolioAppearance({ item }: { item: Portfolio | undefined }) {
  const [color, setColor] = useState(item?.color ?? '#059669');
  const [icon, setIcon] = useState(item?.icon ?? 'wallet');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const terms = normalize(query).split(/\s+/);
  const matches = groups
    .filter((group) => !category || group.id === category)
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => terms.every((term) => entry.search.includes(term))),
    }))
    .filter((group) => group.entries.length);

  return (
    <>
      <div className="color">
        <label className="color">
          {accountsRu.color}
          <input type="color" name="color" value={color} onChange={(event) => setColor(event.target.value)} />
        </label>
        <span aria-live="polite">
          <PortfolioIcon item={{ color, icon }} /> {accountsRu.portfolioIcons[icon].label}
        </span>
      </div>
      <div role="group" aria-label={accountsRu.portfolioIcon} className="portfolio-picker">
        <strong>{accountsRu.portfolioIcon}</strong>
        <input type="hidden" name="icon" value={icon} />
        <input
          type="search"
          aria-label={accountsRu.iconSearch}
          placeholder={accountsRu.iconSearch}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
        <select
          aria-label={accountsRu.iconCategory}
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">{accountsRu.allIconCategories}</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.label}
            </option>
          ))}
        </select>
        <div className="portfolio-results" key={JSON.stringify([category, query])}>
          {matches.length === 0 && (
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
              {group.entries.map(({ key, label }) => (
                <button
                  type="button"
                  className="plain"
                  key={key}
                  aria-label={label}
                  title={label}
                  aria-pressed={icon === key}
                  onClick={() => setIcon(key)}
                >
                  <PortfolioIcon item={{ color: icon === key ? color : 'currentColor', icon: key }} />
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
