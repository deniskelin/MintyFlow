import { useEffect, useState } from 'react';
import { appIconPath, readAppIconAppearance, type AppIconAppearance } from './app-icons';

export function useAppIconAppearance(): AppIconAppearance {
  const [appearance, setAppearance] = useState(readAppIconAppearance);
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const sync = () => {
      const next = readAppIconAppearance();
      setAppearance((current) =>
        current.palette === next.palette && current.theme === next.theme ? current : next,
      );
    };
    sync();
    const observer = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(sync);
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-palette'],
    });
    return () => observer?.disconnect();
  }, []);
  return appearance;
}

export function AppIcon({
  className,
  width = 30,
  height = 30,
}: {
  className?: string;
  width?: number;
  height?: number;
}) {
  const { palette, theme } = useAppIconAppearance();
  return (
    <img
      className={className}
      width={width}
      height={height}
      alt=""
      src={appIconPath(palette, theme, 'rounded', 64)}
    />
  );
}
