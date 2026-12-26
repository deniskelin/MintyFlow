import { useState } from 'react';
import {
  Briefcase,
  Car,
  ChartNoAxesCombined,
  Coins,
  Gift,
  Heart,
  House,
  PiggyBank,
  Plane,
  Star,
  Target,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { portfolioIconSchema, type Portfolio, type PortfolioIconName } from '@mintyflow/contracts';
import { accountsRu } from './accounts-ru';

const icons = {
  wallet: Wallet,
  home: House,
  briefcase: Briefcase,
  piggyBank: PiggyBank,
  coins: Coins,
  chart: ChartNoAxesCombined,
  car: Car,
  plane: Plane,
  heart: Heart,
  gift: Gift,
  target: Target,
  star: Star,
} satisfies Record<PortfolioIconName, LucideIcon>;

export function PortfolioIcon({ item }: { item: Pick<Portfolio, 'icon' | 'color'> }) {
  const Glyph = icons[item.icon ?? 'wallet'];
  return <Glyph aria-hidden="true" className="portfolio-icon" size={18} color={item.color} />;
}

export function PortfolioAppearance({ item }: { item: Portfolio | undefined }) {
  const [color, setColor] = useState(item?.color ?? '#059669');
  const [icon, setIcon] = useState(item?.icon ?? 'wallet');
  return (
    <>
      <label className="color">
        {accountsRu.color}
        <input type="color" name="color" value={color} onChange={(event) => setColor(event.target.value)} />
        <PortfolioIcon item={{ color, icon }} />
      </label>
      <div role="group" aria-label={accountsRu.portfolioIcon} className="portfolio-icons">
        <strong>{accountsRu.portfolioIcon}</strong>
        <input type="hidden" name="icon" value={icon} />
        {portfolioIconSchema.options.map((key) => (
          <button
            type="button"
            className="plain"
            key={key}
            aria-label={accountsRu.portfolioIcons[key]}
            title={accountsRu.portfolioIcons[key]}
            aria-pressed={icon === key}
            onClick={() => setIcon(key)}
          >
            <PortfolioIcon item={{ color: icon === key ? color : 'currentColor', icon: key }} />
          </button>
        ))}
      </div>
    </>
  );
}
