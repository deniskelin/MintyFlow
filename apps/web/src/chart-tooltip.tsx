import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

type PlotBox = { left: number; top: number; bottom: number; width: number };

const GAP = 8;
const MARGIN = 8;

export function chartDayIndex(clientX: number, box: Pick<PlotBox, 'left' | 'width'>, count: number) {
  if (count <= 0 || box.width <= 0) return -1;
  const index = Math.floor(((clientX - box.left) * count) / box.width);
  return Math.min(count - 1, Math.max(0, index));
}

export function tooltipPosition(
  plot: PlotBox,
  xPercent: number,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
) {
  const anchor = plot.left + (plot.width * xPercent) / 100;
  const left = Math.min(
    Math.max(anchor - size.width / 2, MARGIN),
    Math.max(MARGIN, viewport.width - size.width - MARGIN),
  );
  let top = plot.top - size.height - GAP;
  if (top < MARGIN) {
    const below = plot.bottom + GAP;
    top = below + size.height <= viewport.height - MARGIN ? below : plot.top + GAP;
  }
  top = Math.min(Math.max(top, MARGIN), Math.max(MARGIN, viewport.height - size.height - MARGIN));
  return { left, top };
}

export function ChartTooltip({
  plot,
  x,
  children,
}: {
  plot: RefObject<Element | null>;
  x: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    const place = () => {
      const element = ref.current;
      const box = plot.current?.getBoundingClientRect();
      if (!element || !box) return;
      const next = tooltipPosition(
        box,
        x,
        { width: element.offsetWidth, height: element.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      );
      setPosition((current) =>
        current && current.left === next.left && current.top === next.top ? current : next,
      );
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [plot, x, children]);
  return (
    <div
      ref={ref}
      className="chart-tooltip"
      role="tooltip"
      style={position ? { left: position.left, top: position.top } : { visibility: 'hidden' }}
    >
      {children}
    </div>
  );
}
